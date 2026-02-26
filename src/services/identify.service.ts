import type { Contact, Prisma } from "@prisma/client";
import { LinkPrecedence } from "@prisma/client";
import prisma from "../utils/prisma";

export interface IdentifyRequest {
    email?: string;
    phoneNumber?: string;
}

export interface ConsolidatedContact {
    primaryContactId: number;
    emails: string[];
    phoneNumbers: string[];
    secondaryContactIds: number[];
}

export interface IdentifyResponse {
    contact: ConsolidatedContact;
}

/**
 * Core identity reconciliation service.
 *
 * Algorithm:
 * 1. Fetch all contacts matching input email OR phoneNumber.
 * 2. If none → create a new primary contact.
 * 3. Else:
 *    a. Collect all primary IDs involved (direct primaries + linkedIds of secondaries).
 *    b. Fetch every contact connected to those primaries.
 *    c. Determine the oldest primary (lowest createdAt).
 *    d. Demote any other primaries to secondary (linkedId → oldest primary).
 *    e. If the request introduces a new email or phone not yet in the cluster,
 *       create a new secondary contact.
 * 4. Return consolidated response with de-duplicated emails/phones,
 *    primary's values first.
 */
export async function identify(
    request: IdentifyRequest
): Promise<IdentifyResponse> {
    const { email, phoneNumber } = request;

    return prisma.$transaction(async (tx) => {
        // ---------------------------------------------------------------
        // Step 1: Fetch all non-deleted contacts matching email OR phone
        // ---------------------------------------------------------------
        const whereConditions: Prisma.ContactWhereInput[] = [];
        if (email) {
            whereConditions.push({ email });
        }
        if (phoneNumber) {
            whereConditions.push({ phoneNumber });
        }

        const matchingContacts = await tx.contact.findMany({
            where: {
                OR: whereConditions,
                deletedAt: null,
            },
            orderBy: { createdAt: "asc" },
        });

        // ---------------------------------------------------------------
        // Step 2: No matches → create a brand-new primary contact
        // ---------------------------------------------------------------
        if (matchingContacts.length === 0) {
            const newContact = await tx.contact.create({
                data: {
                    email: email || null,
                    phoneNumber: phoneNumber || null,
                    linkPrecedence: LinkPrecedence.primary,
                },
            });

            return buildResponse(newContact, []);
        }

        // ---------------------------------------------------------------
        // Step 3a: Collect all primary IDs involved
        // ---------------------------------------------------------------
        const primaryIds = new Set<number>();
        for (const contact of matchingContacts) {
            if (contact.linkPrecedence === LinkPrecedence.primary) {
                primaryIds.add(contact.id);
            } else if (contact.linkedId !== null) {
                primaryIds.add(contact.linkedId);
            }
        }

        // ---------------------------------------------------------------
        // Step 3b: Fetch EVERY contact in the cluster (primaries + their secondaries)
        // ---------------------------------------------------------------
        const allContacts = await tx.contact.findMany({
            where: {
                OR: [
                    { id: { in: Array.from(primaryIds) } },
                    { linkedId: { in: Array.from(primaryIds) } },
                ],
                deletedAt: null,
            },
            orderBy: { createdAt: "asc" },
        });

        // ---------------------------------------------------------------
        // Step 3c: Determine the oldest primary
        // ---------------------------------------------------------------
        const primaries = allContacts.filter(
            (c) => c.linkPrecedence === LinkPrecedence.primary
        );
        // Sorted by createdAt asc, so first is oldest
        const oldestPrimary = primaries[0];

        // ---------------------------------------------------------------
        // Step 3d: Demote newer primaries to secondary
        // ---------------------------------------------------------------
        const demotedIds: number[] = [];
        for (const p of primaries) {
            if (p.id !== oldestPrimary.id) {
                await tx.contact.update({
                    where: { id: p.id },
                    data: {
                        linkPrecedence: LinkPrecedence.secondary,
                        linkedId: oldestPrimary.id,
                    },
                });
                demotedIds.push(p.id);

                // Also re-point any secondaries that were linked to the demoted primary
                await tx.contact.updateMany({
                    where: {
                        linkedId: p.id,
                        id: { not: p.id },
                        deletedAt: null,
                    },
                    data: {
                        linkedId: oldestPrimary.id,
                    },
                });
            }
        }

        // ---------------------------------------------------------------
        // Step 3e: Create new secondary if request introduces new info
        // ---------------------------------------------------------------
        const clusterEmails = new Set(
            allContacts.map((c) => c.email).filter(Boolean)
        );
        const clusterPhones = new Set(
            allContacts.map((c) => c.phoneNumber).filter(Boolean)
        );

        const hasNewEmail = email && !clusterEmails.has(email);
        const hasNewPhone = phoneNumber && !clusterPhones.has(phoneNumber);

        // Also check: even if both values exist in the cluster individually,
        // this exact combination might not exist → create secondary
        const exactMatchExists = allContacts.some(
            (c) =>
                (email ? c.email === email : c.email === null) &&
                (phoneNumber
                    ? c.phoneNumber === phoneNumber
                    : c.phoneNumber === null)
        );

        let newSecondary: Contact | null = null;
        if (hasNewEmail || hasNewPhone) {
            newSecondary = await tx.contact.create({
                data: {
                    email: email || null,
                    phoneNumber: phoneNumber || null,
                    linkedId: oldestPrimary.id,
                    linkPrecedence: LinkPrecedence.secondary,
                },
            });
        }

        // ---------------------------------------------------------------
        // Step 4: Re-fetch the final cluster to build the response
        // ---------------------------------------------------------------
        const finalContacts = await tx.contact.findMany({
            where: {
                OR: [
                    { id: oldestPrimary.id },
                    { linkedId: oldestPrimary.id },
                ],
                deletedAt: null,
            },
            orderBy: { createdAt: "asc" },
        });

        const secondaries = finalContacts.filter(
            (c) => c.id !== oldestPrimary.id
        );

        return buildResponse(oldestPrimary, secondaries);
    });
}

/**
 * Build the consolidated API response from a primary contact and its secondaries.
 * Primary's email/phone appear first; duplicates are removed.
 */
function buildResponse(
    primary: Contact,
    secondaries: Contact[]
): IdentifyResponse {
    const emails: string[] = [];
    const phoneNumbers: string[] = [];
    const secondaryContactIds: number[] = [];

    // Primary values first
    if (primary.email) emails.push(primary.email);
    if (primary.phoneNumber) phoneNumbers.push(primary.phoneNumber);

    // Then secondaries in creation order
    for (const s of secondaries) {
        secondaryContactIds.push(s.id);

        if (s.email && !emails.includes(s.email)) {
            emails.push(s.email);
        }
        if (s.phoneNumber && !phoneNumbers.includes(s.phoneNumber)) {
            phoneNumbers.push(s.phoneNumber);
        }
    }

    return {
        contact: {
            primaryContactId: primary.id,
            emails,
            phoneNumbers,
            secondaryContactIds,
        },
    };
}
