# Sample Seed Profile: Jordan Lee

Jordan Lee is a fictional Lakeview State University student. Imported facts go through proposal review. Approved changes are stored in the workspace profile.

## 0. Identity facts

| ID | Fact |
|---|---|
| L1 | Jordan Lee is based in Lakeview, OR. The sample LaTeX header contains the contact information. |
| L7 | Available for Co-op: Fall 2027. |
| L8 | Refer to the pilot partner as a regional utility client. |
| L10 | Work authorization: _(the candidate fills this in in Settings)_ |

## 1. Education (E)

| ID | Fact |
|---|---|
| E1 | Lakeview State University, B.S. Computer Science, expected June 2029. |
| E2 | Cumulative GPA 3.71. |
| E3 | Dean's List, Fall 2025. |
| E4 | North Shore Computing Scholarship and Lakeview Access Scholarship. List names without amounts. |
| E6 | Completed Data Structures and Computer Systems. |

## 2. Cedar Ridge Labs (O): Software Engineer

| ID | Fact |
|---|---|
| O1 | Designed Dockworks, a sensor data gateway that connects field devices to a shared API. |
| O2 | Created reusable device adapters and a release checklist shared by product, networking and deployment teams. |
| O5 | Built PipeSketch, a visual editor for defining sensor validation workflows. |
| O6 | Implemented the Rill compiler and bytecode VM in Rust and WebAssembly. |
| O7 | Added round trip conversion between diagrams and source files, plus diagnostics that trace a failed validation step to its source line for debugging and troubleshooting. |
| O9 | Reduced example workflow setup from 34 to under 8 minutes in internal demonstrations. Maintained about 320 automated tests for the editor and compiler. |
| O11 | Built Beacon Queue, a sensor import queue using Axum and libp2p, with scoped authorization, signed requests, isolated workers and audit logs. |
| O12 | Beacon Queue internal policy tests recorded a 24% reduction in unsafe tool execution. Always qualify this result with “in internal policy tests”. |
| O13 | Packaged Beacon Queue as a single binary, cutting test setup from 22 to under 4 minutes. |
| O14 | Implemented 64 REST API routes across 9 Rust crates and shipped 24 versioned releases for Beacon Queue. |
| O15 | Reviewed access tokens, worker boundaries and release artifacts and fixed issues from those audits. |
| O16 | Automated security validation and signed releases for 4 platform targets. |
| O17 | Built an 18 page operations console with OIDC, SAML SSO, RBAC, device topology and telemetry. |
| O18 | Built an MCP interface for checking device status in the lab. |
| O19 | Built 5 monitoring tools across 12 deployments that exposed 48 device endpoints. |
| O21 | Delivered sensor monitoring demonstrations and integration tests for a regional utility client, with repeatable installation and validation. |
| O23 | Worked with product, networking and deployment teams to plan pilot releases and troubleshoot device integration. |

## 3. Campus Lantern (B): Founder

| ID | Fact |
|---|---|
| B1 | Founded a campus equipment lending platform for clubs. Web, iOS and Android clients share a backend for reservations, pickup reminders and inventory search. |
| B3 | Used Next.js, React and TypeScript on the web, SwiftUI on iOS, Kotlin and Jetpack Compose on Android, and PostgreSQL on the backend. |
| B4 | Shipped the web app and ran betas via iOS TestFlight and Android test builds. |
| B5 | Ran 2,430 passing automated tests before the beta. |
| B6 | Presented the platform at Lakeview Demo Night and received 46 waitlist registrations from 310+ clicks. |
| B7 | Built permission checks, student email verification and workflows for moderating equipment listings. |
| B8 | Ranked equipment by availability, pickup location and category and excluded items marked for maintenance. |
| B9 | Built Lantern Sync to transfer end to end encrypted inventory exports between check in stations using a short pairing code. |
| B10 | Worked with club inventory leads to revise pickup reminders and organize equipment returns. |
| B12 | Ran the backend in containers on 3 self managed servers with private Git hosting, nightly backups and documented recovery drills. |

## 4. Projects

### Task Harbor (A): Local Automation Toolkit

| ID | Fact |
|---|---|
| A1 | Built a Node.js toolkit for automating recurring document and file tasks. |
| A2 | Implemented 32+ commands across a browser extension, desktop app and command line interface. |
| A3 | Added scheduled jobs, progress reporting and retries after interruptions. |
| A4 | Indexed 620+ meeting notes and issue summaries across 3 source folders. |
| A5 | Used Qdrant, hybrid search, semantic reranking and incremental indexing. |
| A7 | Shipped Harbor Desktop in Electron for Windows and macOS with authenticated terminal and file access, supervised execution and SSO. |
| A8 | Built an ESP32-S3 dictation shortcut prototype. Wake word detection took 2 to 4 seconds to first audio. |
| A10 | Maintained 68 test suites for the command adapters and scheduler. |

### TrailWatch Maps (G): Trail Conditions & Route Planning

| ID | Fact |
|---|---|
| G1 | Worked in a 3 person team at Ridge Code Sprint 2026 and received the Mapping Award. |
| G2 | Combined elevation rasters, GeoTIFF imagery and ranger reports into a map of park conditions. |
| G3 | Built a web dashboard and native SwiftUI reporting app. |
| G4 | Used OpenStreetMap graph routing that excludes closed trails and returns partial routes where condition reports are missing. |
| G5 | Deployed the mapping service on Vultr and added GeoTIFF reprojection. |

### LabPad (C): Interactive Physics Lab Notebook

| ID | Fact |
|---|---|
| C1 | Built a physics lab notebook with adjustable simulations and charts for classroom experiments. |
| C2 | Added equation rendering, synchronized controls, saved scenarios and simulation playback. |
| C3 | Validated the notebook with 84 test cases and received the Learning Tools Award at Workshop Jam 2026. |

### VisitLog (V): Community Care Check In Prototype

| ID | Fact |
|---|---|
| V1 | Earned runner up in the Community Care Track at Civic Build Day 2026 and a Lakeview Demo Series showcase spot. |
| V2 | Worked with designers and volunteers during a 16 hour build to prototype accessible check in forms and a review dashboard. |
| V3 | In prototype demonstrations, intake went from 7 minutes to under 2 minutes and staff review from 6 minutes to under 90 seconds. |
| V4 | Built 18 API routes with Next.js, React, TypeScript, Supabase and OpenCV. |

### Other projects (S)

| ID | Fact |
|---|---|
| S1 | Built CourseSketch with JavaScript, HTML, CSS and Supabase to help students plan elective schedules. |
| S5 | Reading Loop: reading list with 12 collections, daily reminders and audio previews. |
| S9 | Wrote Bash and Python tooling for a Linux home lab, with Docker, Git, CI/CD, Cloudflare DNS and tested backup restores. |

### Hardware (W)

| ID | Fact |
|---|---|
| W1 | Built a tabletop sorting robot with course teammates using LabVIEW. Shared a test log across 28 trial runs. |
| W2 | Wrote C and C++ code for an ESP8266 sensor node with a local configuration page. |
| W3 | Built a Python and FastAPI dashboard to inspect readings during hardware tests. |

## 5. Approved bullet library

The sample bullet library comes from [body_baseline.json](../../templates/body_baseline.json). The fact IDs on each bullet refer to the tables above.
