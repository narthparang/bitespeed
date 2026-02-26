import express, { Request, Response, NextFunction } from "express";
import identifyRouter from "./routes/identify.route";
import { AppError } from "./utils/errors";

const app = express();

// --------------- Middleware ---------------
app.use(express.json());

// --------------- Health Check ---------------
app.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok" });
});

// --------------- Root ---------------
app.get("/", (_req: Request, res: Response) => {
    res.status(200).json({
        service: "BiteSpeed Identity Reconciliation",
        version: "1.0.0",
        endpoints: {
            "POST /identify": "Identify and reconcile contacts",
            "GET /health": "Health check",
        },
    });
});

// --------------- Routes ---------------
app.use("/", identifyRouter);

// --------------- Global Error Handler ---------------
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(`[ERROR] ${err.message}`, err.stack);

    if (err instanceof AppError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
    }

    res.status(500).json({ error: "Internal Server Error" });
});

export default app;
