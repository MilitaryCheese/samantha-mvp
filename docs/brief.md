Assessment Brief: Build and demo an MVP for a ‘Medical Document Processing AI Agent’ called ‘Samantha’ to solve the following problem statements:



Timeframe: 48h from when access to de-identified data is granted



A. Core problem: Medical document inference, data extraction and automated filing problem:

Read the incoming document using OCR and AI (be selective and iterative on which ones you use) to extract the 7 key properties accurately from the document (see Resource 1 below)
Categorise what the document is e.g. imaging report (categorise may trigger different workflow)
Enable human receptionist review of extracted 7 properties (see A1 below) with override ability before importing the document into the practice management software.
Other core / extra functionality for automation:
Verification of Patients and User (GP Doctors) fields against existing database records.
Use patient identifier such as date of birth for patient verification
Bulk upload and Auto Bulk import
Document Queuing 
Other document tools:
Splitting up of bath documents
Delete document to recycle bin
Merge documents
Etc.


B. Bonus task: Design and MVP anything else that you think could be useful. You can run ideas by us.





Resource 1. 8 Fields: Required for filing a document under doctors inbox (requires doctor review)

Patient name - drop down / search only
Date of report - enter text or drop down
Subject: ultrasound of your left foot - enter text only
Contact of source: lakes radiology enter or drop down
Inbox Type: This field is driven by document ‘Category’. Clinical document categories that need to be reviewed by the GP doctor (Imaging, specialist letters, pathology etc.) need to go to ‘Doctor’s Inbox’. Documents that don’t need GP doctor review should go to ‘Patient’s File’
Store in: Ability to select or pre-select for a batch of documents: “Correspondence” or “Investigations” (requires doctor to review e.g. imaging)
User (GP Doctor): The GP Doctor not the reporting doctor / specialist: e.g. Dr Smith
Category: 
Admissions summary

Advance care planning 

Allied health letter

Certificate 

Clinical notes

Clinical photograph

Consent form

DAS21

Discharge summary

ECG

Email

Form

Immunisation

Indigenous PIP

Letter

Medical imaging report 

MyHealth registration

New PT registration form

Pathology results

Patient consent

Record request 

Referral letter

Workcover

Workcover consent





Resource 2. Loom video of current manual workflow using the PMS (Best Practice) Bulk Document Import Tool



https://www.loom.com/share/aeb6f41a93e0418d99f9fdbad0fdd272?sid=f34a5ebc-4212-45ab-8993-df76fe4b78b3





Resource 3. Folder of fully de-identified medical documents to build with



See attached documents





Recommended Tech Stack:



Frontend: NextJS (Typescript) + Vercel



Backend: NestJS (TypeScript) + AWS host



Database & Auth: Supabase (Postgres, Storage, Row-Level Security)



Infrastructure: AWS (EC2, Lambda, SQS, DynamoDB, CloudWatch), managed with Terraform & GitHub Actions





AI Models:



Google Vertex AI: Gemini 2.5 Flash (primary document extraction)



AWS Bedrock: Claude 3.5 Sonnet (fallback)



Self-hosted Qwen 3 (for clinics needing on-prem AI)



OCR: Azure Document Intelligence (default) + PaddleOCR (self-hosted option)



Integrations: Halo Connect and Best Practice EHR



Coding tools: Cursor and Codex