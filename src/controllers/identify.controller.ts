import { Request, Response, NextFunction } from "express";
import { identify } from "../services/identify.service";
import { AppError } from "../utils/errors";

export async function identifyController(
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> {
    try {
        const { email, phoneNumber } = req.body;

        // Validate: at least one of email or phoneNumber must be provided
        if (!email && !phoneNumber) {
            throw new AppError(
                "At least one of 'email' or 'phoneNumber' must be provided.",
                400
            );
        }

        // Normalize inputs
        const normalizedEmail = email ? String(email).trim().toLowerCase() : undefined;
        const normalizedPhone = phoneNumber ? String(phoneNumber).trim() : undefined;

        const result = await identify({
            email: normalizedEmail,
            phoneNumber: normalizedPhone,
        });

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
}
