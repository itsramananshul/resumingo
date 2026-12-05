# Use Resumingo

Your workspace defaults to `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. On the first launch after an update, Resumingo moves the old default workspace automatically if the new folder does not exist.

## Set up your profile

1. Open **Resumes > Upload resume** and select your own `.tex`, `.pdf`, or `.docx`. You can also drop the file on **Resumes**.
2. Open the import review. Read the source quotes, correct any details, and approve the changes you want to keep. Check **Profile** for the resulting facts, skills, and identity.
3. In **Resumes**, choose **Set as Base** for the resume you want to tailor from, then approve the proposal in **Pending changes**. For a compatible LaTeX resume, the app checks the header and footer before using your layout.

If you keep your profile in files, use **Import seed from a folder…** on the welcome screen or under **Settings > Template and workspace > Seed profile**. The folder must contain `seed_profile.md`, `skills_inventory.md`, and `identity.json`. In the web app, enter the folder's absolute path. **Import seed profile** uses the fictional Jordan Lee sample. Both buttons send proposed changes for review.

![Resume import review with the compiled preview and template split](screenshots/dark-1280x800/resume-import-pdf.png)

## Add facts from notes or chat

In **Notes**, choose **New note** and write or paste a brain dump. Click **Extract** or press Ctrl+Enter to propose facts. In **Extraction review**, check the quotes against what you wrote and answer any follow-up questions.

Ctrl+J opens the **Assistant**. Ask about a run or request a change. For example, ask it to add an ATS rule for testing jobs. Review the resulting proposal in **Pending changes**.

In the Assistant, hold Ctrl+Space to record and release it to transcribe, or use the mic button. Press Esc to discard a recording. The transcript goes into the message box for review. Press Enter to send it, or enable automatic sending in **Settings > Voice**. The mic button opens speech setup if you still need the model.

## Tailor a resume

1. Open **New Run**, paste the full posting into **Job description**, and click **Analyze resume**. The optional **Apply URL** records a link to the posting.
2. Read **ATS Report > Before**. Check missing requirements and keyword gaps. Read the **Eligibility** banner if it appears. A graduation window mismatch is an eligibility issue.
3. Click **Tailor**. Open **Debate** to see the draft, review, and responses. If the run needs your input, compare the **Reviewed draft** and **Latest revision** and click **Use this**, or enter a specific instruction under **Directive** and click **Send directive** to restart the debate. For example, "Lead with the test suite and keep the performance qualifier."
4. Open **Diff** to see which facts support each bullet. When paused, deadlocked, or completed, use **Pin** to keep an exact bullet through later model passes, or use **Edit** to change the text and its fact references. The app checks the one-page fit and can shorten text or adjust spacing. After editing a completed draft, choose **Rebuild PDF**. The exported debate transcript records any page-fit passes.
5. Compare **Before** and **After** in **ATS Report**. In **PDF preview**, inspect **Normal**, **ATS safe**, and **What the ATS sees**. The ATS safe copy removes header icon glyphs that can interfere with text extraction.
6. Choose **Export to folder** to copy the PDFs, LaTeX, extracted text, debate transcript, and diff. In the web app, accept the suggested export folder or enter an absolute path. The default is the workspace's `exports/` folder.

![ATS report after tailoring, showing matched and missing skills](screenshots/dark-1280x800/ats-after-skills.png)

## Undo an approval

Open **History** and select a commit to see what changed. Choose **Undo**, then **Undo commit**. Resumingo records a new commit that restores the prior versions. It refuses to undo a change if those files have newer commits or uncommitted edits.
