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

## Career Profile and Resume Bank

Students open **Career profile** to add academic details, skills, links, certifications, projects, experience, career preferences and private PDF resume versions. Personal information comes from the existing student profile. Students grant or revoke TNP access in **Preferences**. Update requests appear on the career profile overview. Existing profile resumes remain available and can be superseded by choosing a primary version in the Career Profile.

Administrators open **Resume Bank**. Staff with a custom role need the **Resume Bank** permission. The directory shows consenting, active students in the staff member's own institution. Filters run on the backend and can be saved on the current browser. Select students for shortlisting, update requests and exports. The ZIP and combined ZIP actions support up to 20 students and 15 MiB of raw PDFs per export. Files above that total are counted as skipped. CSV exports and shortlists support up to 100 selected students.

### Firebase configuration

- Deploy the Firestore rules to the same database the web app uses. The callable defaults to the production named database `default`.
- Create a private Cloud Storage bucket with uniform bucket-level access and public access prevention enforced. Grant the Functions runtime identity object permissions on that bucket. The browser never receives a bucket URL.
- Install the dependencies in `functions` with Node.js 22. Configure `CAREER_DATABASE_ID=default` and `CAREER_BUCKET=<private-bucket-name>` in the Functions environment. `CAREER_MAX_PDF_MB` defaults to 5 and can be set from 1 to 5.
- Deploy `careerBank` before setting `VITE_RESUME_BANK_ENABLED=true` for the Hosting build. The client defaults to `us-central1` for the callable. If the region is changed on the server, set `VITE_CAREER_FUNCTION_REGION` to match.
- Existing profile uploads are managed by the previous attachment workflow. New Resume Bank resumes and certificate PDFs are stored as private objects. Backfill or migration of the older documents is separate from setup.

### Implementation

- `apps/web/src/career-bank.tsx` and `career-bank.css` contain the responsive student and staff workflows.
- `functions/index.cjs` handles authorization, consent, file storage, server-side filtering, ZIP and CSV generation, staff notes, in-app requests and audit records.
- `firestore.rules` protects the student-owned resume availability marker and extends custom staff permissions. The callable uses the Admin SDK for its private collections. Directory pagination uses the automatic Firestore consent index. Combined filters and summary counts currently scan shared profiles in server-side batches, so reads scale with the number of profiles shared.
- Institution-verified numeric academic fields can be maintained by an authorized operator in `students/{uid}/careerStatus/verifiedAcademics` and appear read-only in the student app. This implementation does not include a registrar verification screen.
- The PDF endpoint checks extension, size, header and end marker. Keep PDFs in the private bucket and serve them through the authenticated callable. These checks do not constitute malware scanning.

### Local verification

Run `node --test functions/career-bank.test.cjs` for the callable regression tests. Run `npm run build` for TypeScript and the production bundle. The callable tests use isolated Firebase and Storage doubles to verify authorization, consent, private file lifecycle, skill normalization and verified academic values.

## Bulk student roster and User & Access Management

Open **User & Access Management → Student management → Import & manage** for Excel (.xlsx) and CSV imports. The template uses Email, Name, Branch and Batch, with Name optional. Files are limited to 300 entries and 2 MB. An import previews and validates every row before committing. Importing a known email replaces that row's roster metadata. Students sign up with their own accounts and verify their emails before approval. Branch and batch filters apply to the imported roster. The pending queue also supports bulk approval.

The **Access workspace** uses the `userAccess` callable on the existing named Firestore database. It adds a user directory, invitation workflow, approvals and rejection reasons, scoped custom roles, bulk status and academic metadata changes, session revocation, and audit history.

- `colleges/{collegeId}/accessRoles` contains custom role definitions. `accessAssignments` maps staff accounts to up to eight roles. Every permission is evaluated against the scope of the role that grants it.
- `accessDirectory` contains staff-maintained directory metadata. Department, batch and academic-year scopes use those values. Existing profile fields are displayed for context. A profile field a student can edit does not grant a staff member access to that student.
- `registrationDecisions` stores private rejection messages and blocks the legacy approval path from bypassing a recorded rejection. Authorized reviewers can reconsider the request from the Access workspace.
- `accessAudit` is written by the callable and cannot be changed through the browser. Lifecycle status is enforced by the existing active membership flag. Session revocation revokes Firebase refresh tokens. Previously issued ID tokens may remain valid until Firebase expires them.
- Existing member IDs, sign-ins, roles and placement records continue in place. Job Management, Resume Bank and placement reports still use the existing module roles. Configure them in **Existing module roles**. Scope restrictions from the new workspace apply to the administrative operations implemented by `userAccess`.
- Existing authentication accounts and passwords carry forward. Deploy the Firestore rules, then `userAccess`, then Hosting. To roll back the interface, release the prior Hosting version. Review new role assignments and account status changes independently of the frontend rollout.

The access interface is in `apps/web/src/access-workspace.tsx`, the role and lifecycle logic in `functions/user-access.cjs`, and the roster import in `apps/web/src/roster-import.tsx`. Run `node --test functions/user-access.test.cjs functions/career-bank.test.cjs` and `npm run build` to verify changes.
