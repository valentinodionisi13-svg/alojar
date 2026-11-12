# 0021. Logo and photos for public sites live in one public Storage bucket

Status: accepted · 2026-11-12 (approved by the product owner)

## Context

Each client wants a logo and photos on the public site (today the templates show drawn scenes). Photos must be
readable by anyone who opens the site, and writable only by the organization's own panel users.

## Decision

- One Supabase Storage bucket, `site-media`, **public read**. Paths are `<organization_id>/<site_id>/<random uuid>.<ext>`.
  Nothing private is ever stored there (guest documents or receipts would go in a different, private bucket).
- Only images: JPEG, PNG and WebP. No SVG (it can carry scripts, rule 19). Max 5 MB per file, enforced by the bucket.
- Writes use the signed-in user's own session (never the service role). Storage policies allow insert, update and delete
  only when the first path segment is the user's organization and the user holds the site-editing permission.
- The server action that registers a photo follows rule 3 (Zod, `requirePermission()`, logic). The organization comes
  from the session, never from the browser. The stored path must start with that organization and site.
- `property_sites.content` keeps paths only (`logo`, `cover`, `gallery[]`, and `unit_photos` keyed by unit type id); public pages build the URL from the path.
- Photos belong to where they are shown: 1 logo, 1 cover, up to 30 photos of the complex (gallery), and up to 15 photos
  for each accommodation type (`unit_types`), so a complex with six rentals can show every one. The real ceiling is the
  total space per organization, checked against the plan feature `storage_mb` (data, rule 15). The per-place counts only
  stop accidents.
- The browser shrinks each photo to at most 1600 px before uploading. No new dependency, no server-side image processing.
- Removing a photo from the site also deletes its file. Files left without a reference are cleaned by a later job.

## Consequences

- One migration: bucket, Storage policies, a function that sums an organization's used space.
- A leak test for the policies (rule 1): organization A cannot write or delete in organization B's folder.
- Photos are public by URL once uploaded; the product owner explains this to clients ("what you upload here is visible on your site").

## Built (2026-11-12)

- Migration 14: bucket `site-media` (public, 5 MB, JPEG/PNG/WebP), four Storage policies, `site_media_quota()`.
  16 SQL checks in `phase5_media.sql`; the test stand-in now has a minimal `storage` schema.
- `photo-actions.ts`: upload (checks the bytes, the permission, the limits and the plan space) and remove.
  `next.config.ts` raises the server action body limit to 3 MB.
- `saveSite` keeps the uploaded media; the editor form never carries it.
- Public pages: logo in the header, cover in the hero, gallery section, per-accommodation photos
  (first one on the card, the rest under "Ver N fotos más"). Without a photo, the drawn scene stays.
- Not done: reordering photos, and a job that deletes files nobody references.
