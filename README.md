# BiteSpeed Identity Reconciliation Service

A production-quality identity reconciliation service that links customer contacts across multiple purchases by matching shared emails and phone numbers into a single, consolidated identity.

## Tech Stack

- **Runtime:** Node.js + TypeScript
- **Framework:** Express.js
- **ORM:** Prisma
- **Database:** PostgreSQL

## Architecture

```
src/
├── server.ts                     # Entry point — starts the Express server
├── app.ts                        # Express app factory (separated for testability)
├── routes/
│   └── identify.route.ts         # POST /identify route definition
├── controllers/
│   └── identify.controller.ts    # Request validation & response formatting
├── services/
│   └── identify.service.ts       # Core reconciliation business logic
└── utils/
    ├── prisma.ts                 # Singleton Prisma client
    └── errors.ts                 # Custom AppError class
```

## How Identity Reconciliation Works

### The Problem

A customer may place multiple orders using different email/phone combinations:

| Order | Email | Phone |
|-------|-------|-------|
| 1 | alice@example.com | 1234567890 |
| 2 | bob@example.com | 1234567890 |
| 3 | alice@example.com | 9876543210 |

All three orders belong to the **same person** because they share overlapping contact info.

### The Algorithm

```
1. Fetch all contacts matching the input email OR phoneNumber
2. If no matches → create a new PRIMARY contact
3. If matches exist:
   a. Collect all primary contact IDs in the cluster
   b. Fetch every contact linked to those primaries
   c. Find the oldest primary (by createdAt)
   d. Demote all newer primaries to SECONDARY (linkedId → oldest)
   e. If the request introduces a new email or phone, create a new SECONDARY
4. Return the consolidated response with de-duplicated values
```

### Key Rules

- **Oldest wins:** The contact with the earliest `createdAt` is always the primary.
- **Transactional merges:** When two separate primaries get linked, the merge happens inside a database transaction.
- **No duplicates:** Response arrays contain unique values only, with the primary's values appearing first.

## API

### `POST /identify`

**Request Body:**

```json
{
  "email": "alice@example.com",
  "phoneNumber": "1234567890"
}
```

At least one of `email` or `phoneNumber` must be provided.

**Response (200):**

```json
{
  "contact": {
    "primaryContactId": 1,
    "emails": ["alice@example.com", "bob@example.com"],
    "phoneNumbers": ["1234567890", "9876543210"],
    "secondaryContactIds": [2, 3]
  }
}
```

### `GET /health`

Returns `{ "status": "ok" }` — useful for deployment health checks.

## Setup

### Prerequisites

- Node.js ≥ 18
- PostgreSQL running locally (or accessible via connection string)

### Installation

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your PostgreSQL connection string

# 3. Generate Prisma client
npx prisma generate

# 4. Run database migration
npx prisma migrate dev --name init
```

### Running

```bash
# Development (with auto-reload)
npm run dev

# Production
npm run build
npm start
```

### Testing

```bash
# Requires a running PostgreSQL instance
npm test
```

## Database Schema

```prisma
model Contact {
  id             Int            @id @default(autoincrement())
  phoneNumber    String?
  email          String?
  linkedId       Int?
  linkPrecedence LinkPrecedence @default(primary)  // "primary" | "secondary"
  createdAt      DateTime       @default(now())
  updatedAt      DateTime       @updatedAt
  deletedAt      DateTime?
}
```

## Example Walkthrough

**Step 1:** First request creates a primary contact.

```
POST /identify { email: "a@x.com", phone: "111" }
→ Contact #1 (primary)
```

**Step 2:** New phone for same email creates a secondary.

```
POST /identify { email: "a@x.com", phone: "222" }
→ Contact #2 (secondary, linkedId: 1)
```

**Step 3:** Separate primary arrives.

```
POST /identify { email: "b@x.com", phone: "333" }
→ Contact #3 (primary)
```

**Step 4:** Request bridges both clusters — merge!

```
POST /identify { email: "a@x.com", phone: "333" }
→ Contact #3 demoted to secondary (linkedId: 1)
→ Contact #4 created as secondary (linkedId: 1)
→ Response contains all 4 contacts under primary #1
```
