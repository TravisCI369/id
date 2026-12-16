-- The link of an invite is not kept, but made again from this number and the signing key of the service, so that a helper can open the page of a link that is still valid.
-- Invites from before have none; their link cannot be shown again.
ALTER TABLE invites ADD COLUMN nonce TEXT;
