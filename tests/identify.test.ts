import request from "supertest";
import app from "../src/app";
import prisma from "../src/utils/prisma";

/**
 * Integration tests for POST /identify
 *
 * These tests require a live PostgreSQL database.
 * Set DATABASE_URL in .env before running.
 */

beforeAll(async () => {
    // Clean the Contact table before the suite
    await prisma.contact.deleteMany();
});

afterEach(async () => {
    // Clean between tests for isolation
    await prisma.contact.deleteMany();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe("POST /identify", () => {
    // ----------------------------------------------------------------
    // Test 1: Validation — empty body
    // ----------------------------------------------------------------
    it("should return 400 when neither email nor phoneNumber is provided", async () => {
        const res = await request(app).post("/identify").send({});
        expect(res.status).toBe(400);
        expect(res.body.error).toBeDefined();
    });

    // ----------------------------------------------------------------
    // Test 2: Brand-new contact → creates primary
    // ----------------------------------------------------------------
    it("should create a new primary contact when no match exists", async () => {
        const res = await request(app).post("/identify").send({
            email: "alice@example.com",
            phoneNumber: "1234567890",
        });

        expect(res.status).toBe(200);
        expect(res.body.contact).toBeDefined();
        expect(res.body.contact.emails).toEqual(["alice@example.com"]);
        expect(res.body.contact.phoneNumbers).toEqual(["1234567890"]);
        expect(res.body.contact.secondaryContactIds).toEqual([]);
    });

    // ----------------------------------------------------------------
    // Test 3: Matching existing contact by email
    // ----------------------------------------------------------------
    it("should return the existing primary when email matches", async () => {
        // Seed a primary
        await request(app).post("/identify").send({
            email: "bob@example.com",
            phoneNumber: "1111111111",
        });

        // Same email, same phone
        const res = await request(app).post("/identify").send({
            email: "bob@example.com",
            phoneNumber: "1111111111",
        });

        expect(res.status).toBe(200);
        expect(res.body.contact.emails).toEqual(["bob@example.com"]);
        expect(res.body.contact.phoneNumbers).toEqual(["1111111111"]);
        expect(res.body.contact.secondaryContactIds).toEqual([]);
    });

    // ----------------------------------------------------------------
    // Test 4: New phone for existing email → creates secondary
    // ----------------------------------------------------------------
    it("should create a secondary contact when new phone is introduced for existing email", async () => {
        // Seed
        await request(app).post("/identify").send({
            email: "carol@example.com",
            phoneNumber: "2222222222",
        });

        // Same email, different phone
        const res = await request(app).post("/identify").send({
            email: "carol@example.com",
            phoneNumber: "3333333333",
        });

        expect(res.status).toBe(200);
        const { contact } = res.body;
        expect(contact.emails).toEqual(["carol@example.com"]);
        expect(contact.phoneNumbers).toContain("2222222222");
        expect(contact.phoneNumbers).toContain("3333333333");
        expect(contact.secondaryContactIds.length).toBe(1);
    });

    // ----------------------------------------------------------------
    // Test 5: Merging two separate primary contacts
    // ----------------------------------------------------------------
    it("should merge two primaries when the request connects them", async () => {
        // Create primary A (email only)
        await request(app).post("/identify").send({
            email: "dave@example.com",
            phoneNumber: "4444444444",
        });

        // Create primary B (phone only)
        await request(app).post("/identify").send({
            email: "eve@example.com",
            phoneNumber: "5555555555",
        });

        // Connect A and B
        const res = await request(app).post("/identify").send({
            email: "dave@example.com",
            phoneNumber: "5555555555",
        });

        expect(res.status).toBe(200);
        const { contact } = res.body;

        // Oldest primary stays primary
        expect(contact.emails).toContain("dave@example.com");
        expect(contact.emails).toContain("eve@example.com");
        expect(contact.phoneNumbers).toContain("4444444444");
        expect(contact.phoneNumbers).toContain("5555555555");

        // Primary email/phone should be first
        expect(contact.emails[0]).toBe("dave@example.com");
        expect(contact.phoneNumbers[0]).toBe("4444444444");

        // The newer primary + the linking secondary
        expect(contact.secondaryContactIds.length).toBeGreaterThanOrEqual(1);
    });

    // ----------------------------------------------------------------
    // Test 6: Idempotent duplicate request
    // ----------------------------------------------------------------
    it("should be idempotent for duplicate requests", async () => {
        await request(app).post("/identify").send({
            email: "frank@example.com",
            phoneNumber: "6666666666",
        });

        // Send the same request multiple times
        const res1 = await request(app).post("/identify").send({
            email: "frank@example.com",
            phoneNumber: "6666666666",
        });

        const res2 = await request(app).post("/identify").send({
            email: "frank@example.com",
            phoneNumber: "6666666666",
        });

        expect(res1.body).toEqual(res2.body);
        expect(res1.body.contact.secondaryContactIds).toEqual([]);
    });

    // ----------------------------------------------------------------
    // Test 7: Only email provided
    // ----------------------------------------------------------------
    it("should work with only email provided", async () => {
        const res = await request(app).post("/identify").send({
            email: "grace@example.com",
        });

        expect(res.status).toBe(200);
        expect(res.body.contact.emails).toEqual(["grace@example.com"]);
        expect(res.body.contact.phoneNumbers).toEqual([]);
    });

    // ----------------------------------------------------------------
    // Test 8: Only phoneNumber provided
    // ----------------------------------------------------------------
    it("should work with only phoneNumber provided", async () => {
        const res = await request(app).post("/identify").send({
            phoneNumber: "7777777777",
        });

        expect(res.status).toBe(200);
        expect(res.body.contact.phoneNumbers).toEqual(["7777777777"]);
        expect(res.body.contact.emails).toEqual([]);
    });

    // ----------------------------------------------------------------
    // Test 9: Chain merge — secondary inherits correct primary
    // ----------------------------------------------------------------
    it("should handle chained secondary contacts correctly", async () => {
        // Primary: alice@, phone 111
        await request(app).post("/identify").send({
            email: "alice2@example.com",
            phoneNumber: "8888888888",
        });

        // Secondary: alice@, phone 222 (new phone)
        await request(app).post("/identify").send({
            email: "alice2@example.com",
            phoneNumber: "9999999999",
        });

        // Another request with phone 222 and new email
        const res = await request(app).post("/identify").send({
            email: "alice3@example.com",
            phoneNumber: "9999999999",
        });

        expect(res.status).toBe(200);
        const { contact } = res.body;
        expect(contact.emails).toContain("alice2@example.com");
        expect(contact.emails).toContain("alice3@example.com");
        expect(contact.phoneNumbers).toContain("8888888888");
        expect(contact.phoneNumbers).toContain("9999999999");
    });
});
