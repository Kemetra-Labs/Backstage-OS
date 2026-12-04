// Read-only GitLab transport PORT (BACK-201 mock slice, owner decision 2026-12-04: slice 1, mock only).
// There is deliberately no implementation in src/: no fetch, no client library, no token. BACK-201 allows
// mapping against synthetic fixtures only; a real transport needs the owner's source choice first. The port
// has a single `get`, so a write call cannot be expressed through it.
//
// Reuse: ADAPT of server/src/connectors/github/github.transport.ts (same response shape, network and
// timeout kept apart from HTTP status), itself an ADAPT of the Retail-Tower-Erp be0c518 transport
// pattern (Apache-2.0). No token error yet: this slice has no credential path.

/** One HTTP answer. `body` is the parsed JSON, or undefined when it was not JSON. */
export interface GitLabResponse {
  readonly status: number;
  readonly body: unknown;
  /** Lower-case header names. */
  readonly headers: Readonly<Record<string, string>>;
}

/** Thrown by a transport when no HTTP answer arrived. Any other thrown error is a transport bug. */
export class GitLabTransportFailure extends Error {
  constructor(readonly kind: 'network' | 'timeout') {
    super(`gitlab transport ${kind}`);
    this.name = 'GitLabTransportFailure';
  }
}

export interface GitLabReadTransport {
  /** GET a path relative to the GitLab REST API v4 root, e.g. `/projects/42`. */
  get(path: string): Promise<GitLabResponse>;
}
