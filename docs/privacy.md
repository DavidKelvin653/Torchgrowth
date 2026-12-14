# Privacy, retention and deletion

**Stored:** owner email + Argon2id password hash; per connected LinkedIn account its OIDC subject ID, name, profile picture URL, granted scopes, token expiry and **encrypted** access/refresh tokens (AES-256-GCM, key outside the database); products, media and posts you create; publication receipts (LinkedIn post ID, time, account); an audit log of actions (secrets redacted); AI token usage counts if you configure AI.

**Not stored or requested:** LinkedIn passwords, email address (not requested), connections, messages, other people's data, analytics. No scraping and no automated engagement.

**Where:** only in your PostgreSQL database and private asset volume. Media is served only to signed-in members of the owning workspace.

**Deletion:**
- Disconnect an account: tokens are deleted immediately and revocation is attempted at LinkedIn. Also remove the app under LinkedIn Settings → Data privacy → Permitted services.
- Delete media: the file is removed unless it is part of a published post's record.
- Archive a workspace via `PATCH /api/workspaces/:id {"status":"ARCHIVED"}`. Full workspace deletion: `DELETE FROM workspaces WHERE id=…` cascades to all its data (run from `psql`; UI action planned).
- **Deleting anything in Torch Growth never deletes a post on LinkedIn.** Delete those on LinkedIn itself.

**Backups** contain the same data, encrypted with your passphrase. Apply the same retention to them.
