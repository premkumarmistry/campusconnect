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

## CampusConnect AI first release

The previous portal had a labeled-text job advertisement parser and a manual draft review. The audit found no configured model, chatbot, prompt store, token usage, or model latency data. The new assistant uses controlled lookups and deterministic handlers. There are no model calls or provider secrets.

- **Student assistant** reads the student's own profile and skills, current published jobs in the student's institution, recorded job interest, and the student's placement status when recorded. Portal eligibility checks campus, graduation year, availability and the India-time deadline. Skill coverage compares only explicitly labeled required skills with available student skills.
- **TNP assistant** provides deadline lookups and announcement drafts where the current staff role has job or report access. Student searches require the existing Resume Bank permission and include consenting, active students within the institution. Searches parse a bounded set of filters and inspect up to 100 matching source profiles; job lookups consider the latest 100 publications. The result screen identifies when the source scan reached its cap.
- **Document tools** use `unpdf` in the browser to extract text from files up to 5 MB and 12 pages. The job editor preserves the extracted source and shows explicit, missing, invalid, or conflicting labels next to it. Staff must review the edited draft and publish through the existing workflow. Resume review checks detected headings, potential wording improvements and published skill keywords. Interview practice uses prepared questions and an answer-structure rubric.
- **Conversations** store up to 20 questions per conversation and 20 conversations per account. Answers are held in the current page session. Re-running a question retrieves fresh data under current authorization. Staff administrators can enable or disable access by audience and set per-user daily and monthly limits in AI settings. Defaults are 20 daily and 200 monthly.
- **Security and deployment** use the existing Firebase Auth and the `campusAssistant` callable in `us-central1`. It inherits the server-side `CAREER_DATABASE_ID` setting, defaulting to `default`. Collections under each college are `assistantSettings`, `assistantUsage`, and `assistantUsers/{uid}/conversations`. The existing default-deny Firestore rules already block browser reads and writes to those collections. No new frontend environment variable is required. Deploy the callable before Hosting.

The UI is in `campus-assistant.tsx`, `interview-practice.tsx`, and `campus-assistant.css`. Document extraction is shared through `pdf-text.ts`. The draft editor reuses `job-import.ts` for structured label extraction and duplicate review. Server authorization and retrieval are in `functions/campus-assistant.cjs`.

This release supports text-based PDFs. OCR, image input, general-purpose model reasoning, streaming generation, configurable retention, and verified institution-wide placement analytics are future work. Department-level coordinator permissions from the new User & Access workspace remain separate from the legacy placement module roles used here.

### Verification and operating costs

Run `node --experimental-strip-types --test functions/*.test.cjs tests/campus-assistant-documents.test.cjs` with Node.js 22, then run `npm run build`. The checked fixtures cover eligibility boundaries, strict CGPA thresholds, skill matching and absent data. Production smoke tests use synthetic accounts for isolation, verified role access, and settings. The evaluation fixtures test behavior rather than statistical extraction accuracy.

External model charges are zero at this release's configuration. As a planning example, 100 daily job questions reading up to 100 listings each and 10 staff searches reaching 100 shared profiles each can produce roughly 16,000 document reads per day before additional history calls and any billed index reads. A successful answer performs about four writes. Existing Firebase compute, Firestore, network, and artifact storage charges vary by configuration, region and usage. See the [Firebase Firestore billing documentation](https://firebase.google.com/docs/firestore/pricing).

## OJT Management rollout

The web routes are `/ojt` for students and `/tnp/ojt` for TNP. The Student Profile links to the student's latest submitted OJT record. User & Access Management can open a new campaign targeted to one student. The dedicated OJT workspace handles campaigns, records, verification, exemptions, in-app reminders, CSV exports and private PDFs.

- `colleges/{collegeId}/ojtCampaigns` stores campaign configuration and program/semester pairs.
- `colleges/{collegeId}/ojtAssignments/{campaignId}~{uid}` stores the eligibility snapshot, submission, review states, overrides, exemptions and document metadata. Verification and training status are separate.
- `colleges/{collegeId}/ojtGates/{uid}` stores each applicable deadline and the earliest time job access should block. Campaign creation, publication, review and submissions update records and gates transactionally. Active and scheduled campaigns become effective at the configured India time. Pausing, closing and archiving preserve historical records and remove their gates. Saving an active campaign recalculates the roster snapshot. New enrollments or academic changes require a cohort refresh by saving the campaign again.
- `colleges/{collegeId}/ojtAudit` contains callable-only review, assignment and file-access events. Staff notes are excluded from student responses.
- Files use the existing private bucket under `ojt/{collegeId}/{campaignId}/{uid}/{fileId}.pdf`. Firestore stores document metadata. The callable validates size and PDF markers; it does not provide malware scanning. Browser access to a PDF uses an authenticated callable and a local preview URL.
- Existing single-field indexes support the OJT collection queries. OJT introduces no composite index declarations. Check the named database indexes in staging before releasing a large campaign.

The `ojt` legacy permission is institution-wide. Scoped access roles can pair `ojt.view`, `ojt.review`, `ojt.documents`, and `ojt.export` with staff-managed department, academic year or batch assignments. Scoped reviewers cannot publish campaigns, force updates, grant exemptions, or run bulk actions. Existing Firebase job rules and CampusConnect AI apply the OJT gate to job-related operations. Profile, Career Profile, My OJT, account recovery and sign-out remain available. Student route checks refresh on focus and every 30 seconds.

### Safe deployment sequence

1. Enable the app against a staging Firebase project or emulator. Use the existing named Firestore database ID in `CAREER_DATABASE_ID` and configure `CAREER_BUCKET` with the staging private bucket. Ensure the Functions runtime can read, write, and delete objects there.
2. Deploy the Firestore rules to the intended database and deploy `ojtManagement`, `userAccess`, and `campusAssistant` together in staging. The last two are updated for scoped permissions and job access checks. Keep the existing Resume Bank callable deployed.
3. Set `VITE_OJT_ENABLED=true` for the staging Hosting build. Test with optional and reminder campaigns first, then check a small mandatory cohort with submission, approval, exemption and pause.
4. Promote only after the staging checks pass. Leave production campaigns in Draft until administrators confirm the target preview. To stop enforcement, pause the campaign to remove its blockers before rolling back frontend or rule changes.

### Current boundaries

This workflow caps each campaign at 120 assigned students and previews institutions of up to 1,000 active students. Bulk updates operate on up to 25 records. The company view aggregates approved submissions. Reminders appear in the portal. The Flutter project is a starter scaffold, so the supported mobile experience is the responsive web portal. Profile OJT details are sourced directly from the canonical OJT assignment.

### OJT V2 access overrides and release checks

- The OJT gate document at `colleges/{collegeId}/ojtGates/{uid}` stores the current `jobMode` and `jobChangedAt` alongside existing automatic campaign data. Legacy gates use automatic policy. No migration is required.
- The callable writes the override and its audit event in the same Firestore transaction. Audit events are stored at `colleges/{collegeId}/jobPortalAccess/{uid}/changes/{eventId}` and include the reason, actor, prior mode, new mode, source, campaign and server timestamp. Audit documents are server-only. The browser can read its existing own gate without seeing the audit reason.
- The institution administrator role can change access. Scoped OJT roles retain their existing record, document and report permissions. There are no new role grants, environment variables or composite indexes. Firestore Rules and the Assistant continue to enforce membership, allow authorized grants to bypass automatic OJT restrictions, and enforce explicit restrictions.
- Campaign, module, record and academic filter links use query parameters under `/tnp/ojt`. Searches that may contain student names or IDs stay in memory. Exports support UTF-8 CSV and Excel workbooks. Bulk mutations accept up to 25 students and campaign assignments remain capped at 120. The mentor picker suggests names already used in the campaign and permits manual entry.
- Student policy notices appear in the signed-in portal. Access checks refresh on window focus and every 30 seconds, while Firestore applies the latest policy to protected requests. The current Flutter starter does not contain a Job Portal client.

For release, test with separate administrator, student, scoped staff and suspended student accounts on staging. Confirm that a pending OJT record remains pending after a grant, an ineligible job stays ineligible, and a revoke blocks a direct job link. Verify both exports and review the audit entry. Deploy the Rules to the same configured Firestore databases as OJT, then deploy `ojtManagement` and `campusAssistant`, followed by Hosting. Apply the same sequence to production after approval. If reverting the Hosting build, keep the Rules and Functions enforcing any access policies already written.

### Resume Review Centre

- Staff work at `/tnp/resume-bank`. Students open `/my-resume` from their profile. Published feedback also has a version-specific link from Career Profile.
- `careerBank` uses the existing Career Profile consent record and private resume bucket. Reviews use `colleges/{collegeId}/resumeReviewVersions/{uid}~{version}`; published snapshots are written to its `published` subcollection. An optimistic revision and draft ownership guard concurrent editing. Reviewed files cannot be replaced or removed through the existing resume commands. Legacy profile attachments can be viewed, and students can upload a versioned copy for review.
- Official templates are stored privately in the same bucket under `resume-templates/{collegeId}/{templateId}/{versionId}/`, with read-only published delivery through `careerBank`. The corresponding `resumeTemplates` collection stores targeting and version metadata. Editable formats are DOCX and ODT, with optional PDF previews or standalone PDF references.
- The new custom grants are `resume.view`, `resume.review` and `resume.publish`, applied against existing trusted role scopes. Institution administrators maintain templates. Legacy Resume Bank staff retain institution-level access and existing exports. New collections use the existing default-deny Firestore rules and built-in indexes.
- The review interface draws over the original with PDF.js from the existing `unpdf` package. Search is available for text PDFs. Manual comparison opens two independently controlled PDFs. Browser text selection, flattened annotated exports, and external notifications are outside this release.
- Use synthetic consented accounts to verify reviewing, version protection and template targeting on staging. Deploy `careerBank` and `userAccess` before Hosting. When releasing OJT at the same time, publish the updated rules and include `ojtManagement` and `campusAssistant`. No migration or new package is required.

### Academic Master Data

- The shared Firestore document is `academicMaster/catalog`. Its public fields are campus and curriculum choices with stable IDs, aliases and active mappings. The bundled seed has the five confirmed active campuses. `PUNE` means Pune – Pimple Gurav. Aundh and NIBM retain distinct inactive IDs. Elphinstone's programme availability is controlled by its mappings.
- Institution administrators can edit records and activate or deactivate mappings at `/tnp/academic-master`. The campus, school, programme, branch, academic year and semester picker uses active mappings. Schools, branches and curriculum mappings start empty because the supplied campus list did not designate them. Until mappings are configured, an existing branch or branch from an approved student's imported roster can be kept on file without assigning the student to a school.
- Legacy migration previews 25 accounts at a time. Applying a page adds unambiguous IDs and flags incomplete, conflicting or unknown values at `colleges/{collegeId}/academicReview/{uid}`. Raw campus, programme and branch fields are preserved during the batch operation. An administrator can open a flagged student to make a deliberate correction. That action records before and after values in a private audit subcollection.
- Placement eligibility compares canonical campus identities. This lets legacy Pune and Pimple Gurav profiles meet a Pune requirement without giving Aundh or NIBM the same campus identity. Existing published job links and historical selection values are preserved.
- Deploy `academicMaster`, `ojtManagement`, `careerBank`, `userAccess` and `campusAssistant` together with Firestore rules and Hosting. The catalogue uses built-in indexes and existing institution administrator permissions. Confirm the university's curriculum mappings before applying a bulk migration.

#### Catalogue correction and verification

- The production snapshot reviewed for this correction had seven campus records (five active), one school, six programmes, one branch, and one active campus mapping. The single saved combination was Pune → M.Tech → Data Science and Artificial Intelligence. The Resume Template form formerly rendered the global branches array independently of campus and programme.
- Use **Initialize University Catalogue** to preview and add the approved programme-level catalogue. The initializer preserves existing IDs, labels, durations and activation settings, adds known aliases or missing programme associations, and reports conflicts. On a local copy of the verified snapshot, it proposed three schools, six programmes and 23 branches, and kept the one existing mapping. The next run proposed zero additions.
- Confirm campus availability and programme duration for the relevant cohort before activating mappings. University references include [B.Sc. Analytics](https://mssu.ac.in/b-sc-bachelor-of-science-in-analytics/), [B.A. Psychology](https://www.mssu.ac.in/ba-psychology/), [Management & Commerce Skills](https://mssu.ac.in/school-of-commerce-management-skills/), and [Design & Creative Skills](https://www.mssu.ac.in/design-creative-skills/). Diploma, postgraduate diploma and B.Voc. catalogue entries are pathways where published sources describe exit credentials. Existing programme durations are preserved where published material differs.
- The Academic Mappings CSV uses columns `campus,school,programme,branch` with stable IDs. Imported rows are staged as pending verification. Stage edits, then save the catalogue. Academic years are derived from programme duration. Legacy campus and programme aliases and programme-scoped branch aliases are resolved in the migration preview.
- Student upload buttons disclose that uploading shares the resume and Career Profile with authorized TNP reviewers. Earlier private uploads retain their sharing settings. Approved OJT entries release their own automatic restrictions and prevent the OJT login screen from holding students after approval. Other active requirements and explicit account restrictions remain enforceable.
