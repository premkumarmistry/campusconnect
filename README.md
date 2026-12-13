# CampusConnect

CampusConnect is an off-campus job portal for students and the college Training and Placement cell. This first development increment is a responsive student frontend built with React, TypeScript, and Vite. It uses fictional listings to demonstrate search, filters, sorting, and direct job detail routes.

## Run locally

Use Node.js 22.12 or newer.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the URL printed by Vite. Try `/j/mR4s8WqZaP3` for a sample job detail and `/j/unknown` for the missing-link state. Run `npm.cmd run build` to type-check and build the frontend.

## Firebase identity

Copy `.env.example` to `.env.local` and fill in the values from the Firebase Web app configuration. In Firebase Console, enable Email/Password under Authentication. CampusConnect uses the existing Firestore database with ID `default` in `rtmssucampusconnect`, so set `VITE_FIREBASE_DATABASE_ID=default` for that project. Leave the setting blank for projects using Firestore's `(default)` ID. Publish `firestore.rules` on the selected database before adding roster entries or collecting student profiles. If the project already has rules for other features, merge the CampusConnect matches into the existing rules.

A student creates an account and appears in the pending roster. They send a verification email and confirm their address, then return to CampusConnect to sync verification. A TNP admin can approve the student after that. Approval creates a document at `memberships/{authUid}` and removes the pending request in the same write.

| Field | Type | Value |
| --- | --- | --- |
| `email` | string | The exact email shown on the Firebase Authentication user |
| `collegeId` | string | The college's stable identifier |
| `active` | boolean | `true` for an approved account |
| `role` | string | `student`, `coordinator`, or `admin` |

The UID is the User UID in the Firebase Authentication users list. An authorized Firebase project administrator creates the first verified TNP account's membership with role `admin`. That administrator can then sign in to CampusConnect and open the TNP workspace to view pending and approved students. Admins can approve pending students in their own college. The pilot routes student requests to `rtmssu`. Membership changes and staff provisioning use Firebase Console.

Approved students complete their profile and return to the page they originally opened. Profiles collect name, college ID, program, branch, and graduation year. Confirm these fields with the TNP cell before onboarding students.

To test with local emulators, set `VITE_USE_FIREBASE_EMULATORS=true` in `.env.local`, then run this command with the Firebase CLI. Create and verify a fictional Authentication user in the emulator and add its membership in the emulated Firestore database.

```powershell
firebase emulators:start --project demo-campusconnect --only auth,firestore
```

TNP admins and coordinators can open **Job drafts** at `/tnp/jobs` to save and edit private drafts for their college. Paste a job advertisement and use **Fill fields from advertisement** to extract labeled company, role, location, type, and ISO date values. Drafts retain the original advertisement and HTTPS employer URL in a staff-only Firestore collection.

Use **Save & publish** to save a draft and make it available to students in one step, or **Save draft** to keep unpublished changes for review. Publishing automatically enables interest on the stable `/j/:token` link. For published jobs, **Publish new changes** updates the same link. **Copy link** offers the URL alone or a structured WhatsApp message with the published details. With Firebase configured, approved students see published jobs for their college in Explore and return to the shared job after signing in.

A student with a completed profile can record interest on a job, then open the employer application before the deadline. Firestore Rules enforce one record per student per job. New records store only the signed-in email, with the student UID as the document ID. TNP administrators can open **Student interest** on a job to see the email list and select a student to load their current profile. The list records interest in CampusConnect. The employer handles application submission separately.

The **Student interest** report shows recorded employer link requests and filters students by link status. **Export CSV** downloads the matching email and link-request rows across all pages and records an export audit event. The app keeps only the first employer link request per student per job. Requests made before link tracking was introduced have no recorded timestamp.

The pilot uses Firebase Hosting at `https://rtmssucampusconnect.web.app`. Set `VITE_PUBLIC_ORIGIN` to that origin in local builds to copy links that students can open on other devices.

## Deploy the web app

Run these commands from the repository root after configuring `.env.local`.

```powershell
npm.cmd ci
firebase deploy --only hosting
```

The Hosting predeploy hook builds the app before Firebase uploads it. Hosting serves `dist/index.html` and its linked assets, with rewrites for shared job links and app routes.
