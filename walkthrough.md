# Security Summary

**Reviewed Files**: 9 (`server.ts`, `server/fileStore.ts`, `server/codexAgentCompanion.ts`, `firestore.rules`, `src/components/MarkdownMessage.tsx`, `src/components/GeneratedFileCard.tsx`, `src/components/SettingsModal.tsx`, `src/firebase.ts`, `vite.config.ts`)
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Auth Cert Refresh Flooding | `server.ts` | 1558 | Sending forged tokens with random key IDs repeatedly forced outbound HTTPS fetches to Google's public certificate endpoint. | High | Fixed | Added strict `kid`/`sub` format validation, a 30-second cooldown between forced certificate refreshes, and a short 5-second cache for rejected token hashes. |
| Browser Policy Hardening | `server.ts` | 1421 | Content-Security-Policy restricted plugins/base/forms but did not restrict allowed embedded frames. | Medium | Fixed | Expanded CSP with an explicit `frame-src` allowlist limited to `'self'` and Google sign-in / Firebase domains while keeping iframe preview compatibility. |
| Logout Request Origin Check | `server.ts` | 1981 | `DELETE /api/auth/session` relied solely on `Origin`/`Referer` mismatch checks when those headers were present; a request carrying cookies without any origin headers could still clear the session. | Medium | Fixed | Added an explicit guard requiring `Origin`, `Referer`, same-origin/same-site `Sec-Fetch-Site`, or `X-Requested-With` when cookies are present on session logout. |
| External Host Normalization | `server.ts` | 416 | `resolvesToBlockedIp` did not reject embedded whitespace/control characters or use `net.isIP` for canonical IP literal detection. | Low | Fixed | Rejected empty/whitespace/control-character hostnames and replaced regex IP literal checks with Node's `net.isIP`. |
| Bridge Response Caching | `server.ts` | 3949 | Device frame upload responses on `/api/agent-bridge/frame` did not explicitly set `Cache-Control: no-store`. | Low | Fixed | Added `Cache-Control: no-store` header on `/api/agent-bridge/frame` responses. |
| Transitive Dependencies | `bun.lock` | — | `bun audit` reported advisories in nested transitive packages (`@grpc/grpc-js`, `websocket-driver`, `image-size`, `unzipper`, `uuid`, `cross-spawn`, `minimatch`) pulled by `firebase`, `exceljs`, `pptxgenjs`, and `eslint`. | Medium | Needs Follow-Up | Left major versions pinned to avoid breaking builds; recommend upgrading `firebase`, `exceljs`, `pptxgenjs`, and `eslint` when compatible upstream patches are available. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts` | `GEMINI_API_KEY` is read strictly from server-side `process.env` and never sent to the browser. |
| Access Control & Roles | `server.ts` | Protected `/api/admin/*` routes verify RS256 Firebase ID tokens (`aud`, `iss`, `sub`, `exp`, `iat`, `auth_time`, `email_verified`) and restrict access to the developer account. |
| Per-User Cloud Data | `firestore.rules` | Default deny-all rule with strict `hasAll`/`hasOnly` field validation, verified-owner checks, integer bounds for personal AI character sliders, and developer-only admin collections. |
| Safe Rendering & Previews | `src/components/MarkdownMessage.tsx`, `src/components/GeneratedFileCard.tsx` | Markdown links allow only `http:`, `https:`, `mailto:`, `#`, and relative paths; HTML file previews render inside an empty `sandbox=""` iframe. |
| File Confinement | `server/fileStore.ts` | File IDs are regex-validated and every path is normalized via `path.resolve` + `realpathSync` with strict trailing `path.sep` boundary verification. |
| Desktop Companion Input | `server/codexAgentCompanion.ts` | Uses `execFile`/`spawn` without shell invocation and routes non-ASCII or long text through clipboard paste (`pbcopy` / base64 PowerShell) rather than raw command interpolation. |
| SSRF Controls | `server.ts` | Outbound URL fetches require HTTPS on port 443, disable automatic redirects, resolve DNS against blocked private/loopback/metadata ranges, and cap response bytes. |
| Speed & Resilience | `server.ts` | Enabled `ipv4first` DNS ordering, pre-warmed Gemini TLS and Google public cert caches at startup, tightened hedged model racing delays/timeouts, expanded verified token cache to 1,500 entries and TTS phrase LRU cache to 200 entries, and lowered API JSON gzip threshold to 512 bytes. |

## PoC Verification

### Auth Certificate Refresh Flooding
#### Summary
| Field | Value |
|---|---|
| Issue Type | Outbound Request Amplification / Missing Rate Cooldown |
| Impact | High |
| Affected File | `server.ts:1558` |
| Test Scenario | Sending a burst of malformed Bearer JWTs with unique fake `kid` values (`fake-kid-1`, `fake-kid-2`, ...) to `/api/admin/character`. |

#### How It Was Fixed
Added strict `kid` format checks, a 5-second negative cache for rejected token hashes, and a 30-second cooldown on forced refreshes of Google's public certificates.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives at `requireDeveloper` and calls `verifyFirebaseIdToken(token)` | Token enters verification |
| 2 | `header.kid` fails `/^[a-f0-9-]{8,64}$/i` (or `nowMs - lastCertForceRefreshAt < 30_000`) | Skips outbound cert fetch |
| 3 | Token hash is stored in `invalidTokenCache` for 5 seconds and function returns `null` | **Handled Safely (401 Unauthorized, no external amplification)** |

#### Conclusion
**Fix Verified** — Forged tokens can no longer trigger repeated outbound HTTPS requests or bypass signature checks.

### Logout Origin Check
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Origin Verification on Cookie-Authenticated Route |
| Impact | Medium |
| Affected File | `server.ts:1981` |
| Test Scenario | `DELETE /api/auth/session` with a `Cookie` header and no `Origin`, `Referer`, same-origin `Sec-Fetch-Site`, or `X-Requested-With` header. |

#### How It Was Fixed
Added an explicit guard rejecting cookie-bearing logout requests that omit all origin/fetch-metadata proof headers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `DELETE /api/auth/session` | Cookie header detected |
| 2 | Origin, Referer, `Sec-Fetch-Site`, and `X-Requested-With` checks all fail | Guard triggers |
| 3 | Server returns HTTP `403` (`CSRF_MISSING_ORIGIN`) without clearing cookies | **Handled Safely** |

#### Conclusion
**Fix Verified** — Cross-origin or headerless cookie-clearing requests are blocked.

### External Host Normalization (SSRF Guard)
#### Summary
| Field | Value |
|---|---|
| Issue Type | Hostname Validation Gap |
| Impact | Low |
| Affected File | `server.ts:416` |
| Test Scenario | Submitting a URL hostname with whitespace/control characters or IPv4-mapped IPv6 address to `resolvesToBlockedIp`. |

#### How It Was Fixed
Added explicit control-character/whitespace rejection before blocking rules and switched IP literal detection to `net.isIP`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Hostname enters `resolvesToBlockedIp` | Sanitized and lowercased |
| 2 | Empty/whitespace/control chars return `true` (blocked); private/loopback/metadata IPs blocked by `isBlockedExternalHost`; `net.isIP` classifies canonical literals | Invalid/internal target rejected |
| 3 | Request returns HTTP `400` before any outbound `fetch` | **Handled Safely** |

#### Conclusion
**Fix Verified** — Malformed and internal addresses cannot bypass host validation.
