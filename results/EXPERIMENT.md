# GitHub hosting test protocol and scope

This is an exploratory deployment check on the actual public GitHub Pages origin,
not a controlled provider performance comparison.

## Paths

1. Anonymous command-line download from the temporary GitHub Release.
2. Anonymous browser fetch from Pages directly to the Release (small file, byte
   range, then actual image byte range); API metadata/binary endpoint are controls.
3. Release downloaded and checksum-verified during the Pages build, then image
   read from Pages at the same origin as the SDK/frontend.
4. Cross-origin isolation supplied by the pinned service-worker workaround,
   since the origin response does not supply COOP/COEP itself.

The initial small-file diagnostics were deployed at `09a318f`; their raw browser
result is retained separately. The complete candidate is `400d285`.

## Success checks for the complete candidate

- The deployed EROFS image has the declared length and correct bounded byte
  ranges; invalid ranges are rejected. Build acquisition verifies the full
  SHA-256. Small range probes alone cannot verify the full file.
- A clean Chrome context becomes cross-origin isolated and controlled by the
  service worker, boots Linux, and reaches actual guest command readiness.
- The default Playwright program runs twice, exits zero, returns actual PNGs,
  and uses the same Linux session with distinct program run identities.
- Reset retires that session and starts a different session.
- Invalid JavaScript fails, with no stale PNG; Cancel follows actual guest
  stdout, retires the session, and a later small program recovers.
- No execution API or artifact-upload endpoint is used; browser closure is
  confirmed. Guest Internet access is not part of this deployment.

Preserve failed attempts and record exact tested commits/workflow IDs. First
visit, preparation and Run times are observations on this host/network only.
They do not establish speed superiority, leak freedom, or other host-browser
support.
