# Use Resumingo

Your workspace defaults to `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. On the first launch after an update, Resumingo moves the old default workspace automatically if the new folder does not exist.

Review and accept the Privacy Policy and Terms before opening the workspace. Resumingo asks again when those documents change.

## Set up your profile

1. Open **Resumes > Upload resume** and select your own `.tex`, `.pdf`, or `.docx`. You can also drop the file on **Resumes**.
2. The upload adds extracted facts, skills, and identity to **Profile**. Open the resume to answer or dismiss import questions. Use **Undo** in the import notification or **History** to revert the profile changes.
3. In **Resumes**, choose **Set as Base** for the resume you want to tailor from. Preview a template and accept it to save the Base.

If you keep your profile in files, use **Import seed from a folder…** on the welcome screen or under **Settings > Template and workspace > Seed profile**. The folder must contain `seed_profile.md`, `skills_inventory.md`, and `identity.json`. In the web app, enter the folder's absolute path. **Import seed profile** uses the fictional Jordan Lee sample. Both buttons apply the seed profile in one change you can undo.

![Resume import review with the compiled preview and template split](screenshots/dark-1280x800/resume-import-pdf.png)

## Templates

Choose **Keep my resume’s format** to reuse your LaTeX template or recreate the layout of your PDF or Word resume. The app checks that the extracted LaTeX reproduces the source text. PDF and Word conversion uses your importer model to estimate layout settings. Compare the compiled preview with the source, then choose **Accept template**, **Retry**, or **Adjust**. Word previews show rendered pages when LibreOffice is on PATH and use the document’s text and headings otherwise. You can also choose the Classic, Modern, or Compact Resumingo template.

Open **Settings > Template and workspace > Template** to switch templates or change the footer, QR link, contact lines, icons, link underlining, and supported section titles and order. Review the compiled preview and choose **Save template**. Use **History** to undo a save.

## Add facts from notes or chat

In **Notes**, choose **New note** and write or paste a brain dump. Click **Extract** or press Ctrl+Enter to propose facts. In **Extraction review**, check the quotes against what you wrote and answer any follow-up questions.

Ctrl+J opens the **Assistant**. Review suggested profile, rule, and bullet edits in **Pending changes**. Run controls apply directly and show a result in chat. Ask the Assistant to restart from Extract, keep going, or send a directive to both models. To set the template QR link, send "Set the QR code link to https://example.com". You can also set it in **Settings > Template and workspace**.

In the Assistant, hold Ctrl+Space to record and release it to transcribe, or use the mic button. Press Esc to discard a recording. The transcript goes into the message box for review. Press Enter to send it, or enable automatic sending in **Settings > Voice**. The mic button opens speech setup if you still need the model.

## Tailor a resume

Choose your fact checking level in **Settings > Debate and layout**. The default, **Your own stuff counts**, uses your resumes, profile, notes, and chat. The other modes allow reasonable inferences, skip fact checks, or require approved facts and fact IDs.

1. Open **New Run**, paste the full posting into **Job description**, and click **Analyze resume**. The optional **Apply URL** records a link to the posting.
2. Review the **Job requirements** card if it appears. For a GPA or graduation mismatch you can use the posting value, keep your current value, or enter another. Graduation preselects the latest month allowed by the posting. For GPA, choose an answer before clicking **Tailor**. Work authorization is informational. Answers apply only to this run.
3. Click **Tailor**. Answer any conflicting details in **Debate**. The models rewrite in turns and use the ATS match after each compile. The report shows the current match, best achievable match, and target (85% by default). If your material cannot reach the target, select missing skills or leave them out. You can answer in chat, for example "Yes, include C# and .NET." Selected terms apply only to this run and are marked **Added at your request**. There is no round limit. By default, three rounds with almost no change pause the run. Choose **Continue**, **Use this**, or send a directive.
4. Open **Diff** to see changed bullets and any fact references. When paused or completed, use **Pin** to carry a bullet forward or **Edit** to change it. Choose **Rebuild PDF** after editing a completed draft. Open **Layout** to see page fit changes and warnings. The app tries alternate strategies on a stalled multi-page fit before asking for input.
5. Compare **Before** and **After** in **ATS Report**. In **PDF preview**, inspect **Normal**, **ATS safe**, and **What the ATS sees**. The ATS safe copy removes header icon glyphs that can interfere with text extraction.
6. Choose **Export to folder** to copy the PDFs, LaTeX, extracted text, debate transcript, and diff. In the web app, accept the suggested export folder or enter an absolute path. The default is the workspace's `exports/` folder.

![ATS report after tailoring, showing matched and missing skills](screenshots/dark-1280x800/ats-after-skills.png)

## Undo an approval

Open **History** and select a commit to see what changed. Choose **Undo**, then **Undo commit**. Resumingo records a new commit that restores the prior versions. It refuses to undo a change if those files have newer commits or uncommitted edits.
