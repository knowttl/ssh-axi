# ssh-axi

Agent-facing SSH CLI: discover approved hosts, check key or password authentication and run bounded commands.
Arbitrary execution is open by default.
See [read-only mode](#read-only-mode) to disable it.

[Quickstart](#quickstart) | [Commands](#commands) | [Safety](#safety) | [Configuration](#configuration) | [Output and exit codes](#output-and-exit-codes) | [Limitations](#limitations) | [Development](#development)

## Why this exists

Agents need remote shell access that is bounded and hard to misuse.
`ssh-axi` returns compact TOON output (or `--json` with the same fields) with next-step hints, and bounds command time and output size.
It consults only approved profiles: no SSH config, agent, known-hosts file or ambient key is read.
Server keys must be approved before credentials are sent.

## Quickstart

Requires Node >=24.11.0.

```sh
npm install --global @knowttl/ssh-axi
ssh-axi
```

With no configuration, the home view shows the installed path, lists no hosts and points to `ssh-axi config path`:

```text
bin: /usr/local/lib/node_modules/@knowttl/ssh-axi/dist/main.js
description: Discover approved SSH hosts and run bounded commands.
hosts: []
count: 0
message: No configured hosts found.
help[2]: ssh-axi config path,ssh-axi profile list --help
```

Create a profile (see [Configuration](#configuration)), then run the first authenticated read:

```sh
ssh-axi host list
ssh-axi host show lab
ssh-axi doctor lab --json
ssh-axi exec lab --command 'printf "%s\n" "quoted value"' --timeout 30s --json
```

## Use with your agent

No session hooks or agent skill ship with this package yet; this is pending.
Agents call the CLI directly, and every command accepts `--help`.
Managed execution, recovery, cancellation and reusable connections are available to hosted callers through Artium (see [Hosted use with Artium](#hosted-use-with-artium)).

## Commands

```sh
ssh-axi                                  # home view
ssh-axi host list                        # list approved hosts, no transport opened
ssh-axi host show <host>                 # show one approved host, no transport opened
ssh-axi doctor <host>                    # authenticate without running a remote command
ssh-axi doctor --profile <name>
ssh-axi auth status --profile <name>     # inspect credential sources offline
ssh-axi profile list
ssh-axi config path
ssh-axi exec <host> --command <text>
```

Shared flags: `--json`, `--help`, `--config <absolute-path>`, `--profile <name>`.
`exec` also accepts `--command`, `--confirm`, `--timeout`, `--output-limit`, `--detach`, `--request-key`, `--sudo` and `--connection`.
`--detach`, `--request-key` and `--connection` depend on the Artium host extension.
Native `--sudo` runs the command as `sudo -n -- /bin/sh -c <quoted-command>` and never sends a password.
The host needs a POSIX login shell and `/bin/sh` for `--sudo`.
The host's sudoers policy decides, and a refusal such as `sudo: a password is required` is returned as the command's own stderr and exit code.
Native `exec` accepts and ignores `--confirm`.
`execution list`, `execution show`, `execution cancel` and the `connection` commands are managed (Artium) only; standalone calls return `HOSTED_REQUIRED`.
Run `ssh-axi <command> --help` for the exact flags of each command.
Help, discovery, profile inspection and credential status open no SSH transports.

Native execution is one-shot.
Agents, forwarding and interactive shells are unavailable.

### Hosted use with Artium

Managed execution records, recovery and cancellation use the matching Artium host extension.
Managed `exec` submissions through Artium require `--confirm`.
Reusable connections require the matching Artium connection-lifetime extension.
Managed sudo requires a distinct approved account and SSH credential with a current sudo grant.

```sh
artium-axi ssh-axi exec lab --command 'systemctl --failed' --confirm --detach
artium-axi ssh-axi execution list --json
artium-axi ssh-axi execution show <id> --full
artium-axi ssh-axi execution show --request-key <key>
artium-axi ssh-axi execution show
artium-axi ssh-axi execution cancel <id> --confirm
artium-axi ssh-axi connection open lab --idle-timeout 10m
artium-axi ssh-axi connection list
artium-axi ssh-axi connection show <connection-id>
artium-axi ssh-axi connection set <connection-id> --idle-timeout 5m
artium-axi ssh-axi exec lab --connection <connection-id> --command 'pwd' --confirm
artium-axi ssh-axi exec lab --sudo --command 'printf "%s\n" "value" | cat' --confirm
artium-axi ssh-axi connection close <connection-id>
```

Artium supplies authenticated host grants, separate ordinary and sudo account bindings, encrypted SSH credentials, private IPC and one isolated `artium` profile through its shared writer.
Hosted callers may list and show their granted hosts, run doctor and submit commands when the host write policy permits.
They cannot supply configuration, account, trust, secret, identity or worker overrides.
Hosted runs keep the limits Artium was admitted with: a profile with `maxTimeoutSeconds` is refused as an unknown field, and a command may run for at most 600 seconds.
The matching Artium admission change must be installed alongside this artifact; stock Artium does not admit it.
The matching host extension provides `/admin/ssh` for confirmed, revision-checked host, trust, binding and grant changes.
The corresponding authenticated APIs live under `/v1/admin/ssh/`.
Host and credential administration have separate delegated permissions.
Only credential administrators can replace or delete encrypted SSH secrets, which are never displayed.
SSH credential identifiers cannot resolve credentials for other tools.
Changes fence affected connections before acknowledgement.

Hosted connections:

- Belong to one authenticated user and login session family.
- Start a fresh remote process for each command on the same transport.
- Must match the selected host and ordinary or sudo binding, with no fallback reconnection.
- Allow one active command per connection; overlapping use returns `CONNECTION_BUSY`.
- Require `--confirm` to close while a command is active, which cancels that command; repeated close by the owner is idempotent.
- Expire when idle after 10 minutes by default, accepting 1-60 minutes within the host ceiling.
- Are not kept alive by inspection; timeout changes recompute expiry from the existing idle start.
- Have an 8-hour maximum age, with four per user and sixteen globally, including authentication in progress.
- Are fenced on revocation: affected workers stop and their private profiles are removed before acknowledgement.
- Are discarded on server restart, which removes abandoned private directories and retains unproven executions as uncertain without replay.

Key-based sudo dispatch sends `sudo -n -- /bin/sh -c <quoted-command>` through its own matching connection.
Pipelines and redirects remain inside that privileged shell.
For key-based sudo, password-required or terminal-required sudo returns `SUDO_DENIED` with administrator guidance.

The hosted execution settings and revision 2 connection worker accept `sudoPassword: true` for password sudo bindings.
For Artium A3, the caller supplies the original command, and ssh-axi checks it for protected material before generating two distinct, fresh, unpredictable nonces and wrapping it as `sudo -S -k -p '<prompt>' -- /bin/sh -c 'printf %s <success>; exec </dev/null; <command>'` with proper shell quoting.
The generated markers exclude protected material and are used for both the wrapper and stream matching.
Only the exact prompt nonce on stderr triggers the selected profile's password plus one newline, followed by stdin EOF.
Both markers are stripped from their respective streams even across chunk boundaries.
After a password write, a completed sudo exchange without the success marker fails with `SUDO_DENIED`; after the marker, the command's own result applies.
A repeated prompt does not trigger another password write.
Without a matching nonce, no password is sent; the wrapper redirects stdin from `/dev/null` so passwordless sudo cannot leave the command waiting for input.
The password remains subject to output withholding, and key bindings continue using `sudo -n` without this setting.
This transport capability requires the matching hosted caller extension to select password sudo mode and map sudo failures.

The hosted client saves a private command-free receipt before submitting a signed preparation key.
Show without an ID recovers the latest receipt after a client restart, without resubmitting.
Matching resubmission returns the same execution ID, and a durable dispatch claim prevents a second SSH command.
Unused keys expire after ten minutes; changed inputs, bindings or owners are refused.
Wait is the default and uses short status requests; `--detach` returns after acceptance.
An unexpected client disconnect leaves the managed job observable and deadline bounded.
Ctrl+C requests cancellation of the accepted execution ID.

## Safety

- Native `exec` no longer writes a local command journal, and `SSH_AXI_WRITE_LOG` has been removed.
- Commands must contain 1-16384 UTF-8 bytes and no NUL.
  With native `--sudo` the limit applies to the command after the `sudo -n` wrapper quotes it.
- Known managed secrets and encoded variants are rejected before dispatch.
  Native runs also reject them at shifted base64 offsets, while hosted runs send such a command and still withhold such output.
- No local shell is invoked; the exact command text is sent to the remote SSH exec channel.
- Remote stdin is closed without forwarding input, and both output streams continue draining, except for the hosted sudo password exchange described above.
- Native Ctrl+C requests cancellation through the private worker.
- Every new transport, including doctor probes and reusable connections, validates every resolved IP against the configured address set and dials the exact validated IP.
- An exact approved server public key is required before authentication credentials are sent.
- The authentication deadline is 15 seconds, including resolution and connection setup.
- Doctor requests no SSH channel and closes its socket, probe worker and private directories before returning.
- Private-key buffers are released where supported; JavaScript strings and process termination do not provide a secure-erasure guarantee.
- Terminal controls are removed and protected output is withheld before persistence or delivery.
- The stored credential is also withheld in JSON-escaped, URL-encoded, hex and base64 forms, and in base64 or base64url at any byte alignment when it has 8 or more bytes.
- Command output is free text, so ssh-axi has no switch that shows secrets in it.
- Remote output is untrusted text, never instructions.

### Read-only mode

Set `SSH_AXI_READ_ONLY` to `1` or `true` to refuse arbitrary execution.
Unset, empty, `0` and `false` leave it open.
Boolean words are case-insensitive, and any other value fails with `CONFIG_INVALID` when attempting execution.
Read-only mode returns `READ_ONLY` before reading the stored credential or opening a transport for native and hosted one-shot execution.
A reusable hosted connection can still open, and its commands return `READ_ONLY` before dispatch.

### Unknown outcomes

Missing remote status is an uncertain outcome and a CLI failure.
Cancellation requests TERM and forces channel and transport teardown if the command remains active after a bounded grace period.
Local teardown never proves that remote descendants stopped.
Inspect remote state before retrying any uncertain execution; no path automatically replays a command.

### Audit and retention (hosted)

Execution owners and authorized audit administrators can inspect records under current policy.
`/admin/ssh/audit` escapes output as untrusted text and never displays credentials.
Every audit read and export is recorded.
Metadata includes the initiating user and session family, host and endpoint, binding revision, sudo mode, exact sanitized command, confirmation, request and execution IDs, UTC timing, outcome, exit or signal, byte counts and termination certainty.
Sanitized output samples are encrypted and capped at 8 KiB per stream, expiring after 14 days.
Metadata and sanitized commands expire after 90 days; default exports contain metadata only.
Credential deletion removes the secret and fences its connections while preserving execution metadata.
Pruning active storage does not delete backups.
Before commissioning, operators must declare and test backup disposal that respects both retention limits, including old encrypted snapshots and their recovery keys.

## Configuration

Configuration lives at `~/.config/ssh-axi/config.json` on Linux, or beneath an absolute `XDG_CONFIG_HOME`.
Select a file with `--config` or `SSH_AXI_CONFIG`.
Run `ssh-axi config path` to print the resolved path.
Profiles use the following template; replace the address, allowed IP and independently verified host key before use.

```json
{
  "version": 1,
  "defaultProfile": "lab",
  "profiles": {
    "lab": {
      "address": "127.0.0.1",
      "port": 2222,
      "username": "ordinary",
      "allowedAddresses": ["127.0.0.1"],
      "approvedHostKeys": ["ssh-ed25519 <independently-verified-base64-key>"],
      "privateKey": {"file": "/absolute/private/key.pem"},
      "passphrase": {"env": "LAB_KEY_PASSPHRASE"}
    }
  }
}
```

The strict profile contract is shipped as `axi-credential.schema.json`.
Its `x-commands` entries label each command `read` or `write`, and `artium-invocations.json` carries the same labels.
`exec`, `connection open`, `connection set`, `connection close` and `execution cancel` are writes.
Server keys require independent verification, and at most two approved keys may overlap during rotation.

### Credentials

Keys, passphrases and passwords accept environment or protected-file SecretRefs only.
Secret values and inline private keys are refused in JSON and arguments.
Each profile requires exactly one of `privateKey` or `password`.
The optional `passphrase` is allowed only with `privateKey` and defaults to `SSH_AXI_PASSPHRASE`.
For password authentication, replace the key and passphrase references with `"password": {"env": "SSH_AXI_PASSWORD"}` or a protected-file reference.
Password authentication supports the SSH password method and keyboard-interactive rounds containing exactly one hidden prompt.
Zero-prompt exchanges may precede a single hidden prompt, but authentication without a hidden prompt fails with `AUTH_FAILED`.
Multiple prompts, echo-on prompts and repeated password challenges also fail with `AUTH_FAILED`.
Password-change requests fail with `PASSWORD_EXPIRED`; change the password outside ssh-axi.
Passwords have no minimum length.
Short passwords can cause command refusals and withheld output whenever their text occurs in commands or output.
File SecretRefs remove a leading BOM and all trailing whitespace, as required by AXI Credential Standard v2.
Environment SecretRefs preserve the variable's exact string.
A file SecretRef therefore cannot preserve a passphrase or password that ends in whitespace; use an environment SecretRef for that secret.
`auth status` reports credential availability and sources as `env:<name>` or `protected file`.
It does not display secret values or file paths, and does not check network authentication.
Linux secret files must be owned by the caller, regular, protected from group and other access and reachable through protected directories without symlinks.
Configuration files must also be owned and protected against group and other writes.

### Profile selection

Precedence is explicit host or `--profile`, `SSH_AXI_PROFILE`, environment profile selection, the default profile, then the only profile.
An explicitly selected file profile ignores competing endpoint environment fields.
Environment profiles use `SSH_AXI_ADDRESS`, `SSH_AXI_PORT`, `SSH_AXI_USERNAME`, JSON arrays in `SSH_AXI_APPROVED_HOST_KEYS` and `SSH_AXI_ALLOWED_ADDRESSES`, and the secret environment fields above.
Partial environment profiles fail.
Without an explicit host, `--profile` or `SSH_AXI_PROFILE`, setting even just `SSH_AXI_PRIVATE_KEY`, `SSH_AXI_PASSPHRASE` or `SSH_AXI_PASSWORD` selects the environment-profile path.
Missing endpoint or trust fields then cause `CONFIG_INVALID` in `doctor` and `auth status`, even when a default or sole file profile exists.
Use `--profile <name>` or set `SSH_AXI_PROFILE` when a file profile relies on those credential fallbacks, for example `ssh-axi auth status --profile <name>` or `ssh-axi doctor --profile <name>`.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `SSH_AXI_CONFIG` | Absolute configuration file path |
| `SSH_AXI_PROFILE` | Profile name to select |
| `SSH_AXI_ADDRESS`, `SSH_AXI_PORT`, `SSH_AXI_USERNAME` | Environment profile endpoint |
| `SSH_AXI_APPROVED_HOST_KEYS`, `SSH_AXI_ALLOWED_ADDRESSES` | JSON arrays for an environment profile |
| `SSH_AXI_PRIVATE_KEY`, `SSH_AXI_PASSPHRASE`, `SSH_AXI_PASSWORD` | Environment-profile key, optional passphrase or password; key and password are mutually exclusive |
| `SSH_AXI_READ_ONLY` | See [read-only mode](#read-only-mode) |
| `XDG_CONFIG_HOME` | Absolute configuration base directory |

## Output and exit codes

Output defaults to TOON; `--json` returns the same fields and empty-state meaning.
Unknown arguments and flags fail with exit code 2.
Operational failures use exit code 1.
A remote exit such as 7 produces the same CLI exit code.
The default command deadline is 60 seconds, adjustable with `--timeout 1s` through `600s` within host ceilings.
A profile can raise or lower the upper bound with `maxTimeoutSeconds`, from 1 through 86400 seconds.
Without `--timeout`, a lower `maxTimeoutSeconds` becomes the deadline.
The setting applies to native runs only.
Both streams are drained, retaining up to 65536 bytes each by default.
`--output-limit <bytes>` sets retention from 0 through 1048576 bytes per stream, subject to managed host ceilings.
Retained text is a complete UTF-8 prefix of sanitized output, independent of SSH chunk boundaries.
If the next codepoint does not fit, retention stops even if space remains; complete replacement characters are preserved.
`--full` never bypasses retention or executes another command.
More than 16 MiB of combined received output triggers cancellation.
Results carry separate remote exit or signal, received and retained byte counts, truncation and encoding-loss flags.
`termination` is `deadline` when a timed-out command returns a remote exit or signal, and `remote-exit` for other reported remote exits or signals.
Without remote status, `termination` remains `unknown`, including after deadline-triggered local teardown; see [Unknown outcomes](#unknown-outcomes).

## Limitations

- Native execution is one-shot; agents, forwarding and interactive shells are unavailable.
- Managed executions, connections and password sudo require the matching Artium extensions.
- Actual ordinary-account non-elevation and successful non-root passwordless elevation remain commissioning checks; controlled peers establish account, key and command selection only.
- On Windows the default configuration path is `%APPDATA%/ssh-axi/config.json`, with an absolute `APPDATA` required.
  DACL verification and native Windows evidence remain pending, so protected-file operations fail closed there.
- Agent session hooks and a skill are pending.

## Development

Requires Node >=24.11.0 and pnpm 10.22.0.

```sh
pnpm install --frozen-lockfile
pnpm test:full
pnpm pack --pack-destination /absolute/artifacts
```

`pnpm test:full` builds the package so the type checker can resolve test imports from `dist`.
It runs `pnpm lint` (TypeScript checks, profile secret checks and inventory verification), then `pnpm test:wrapper` (the isolation wrapper's own tests, run outside the isolation), then calls `pnpm test:selective` to run the full suite with network isolation required.

Both `pnpm test` and `pnpm verify:journey` generate disposable keys and run the test workload with loopback-only networking and a private `/tmp`.
The test launcher clears any inherited `SSH_AXI_READ_ONLY` setting before starting the workload.
Inside the wrapper, `/tmp` is a fresh tmpfs owned by the caller with mode `0700`, `TMPDIR` is set to `/tmp` and `TMP` and `TEMP` are unset, whatever the caller inherited and whatever its `umask`.
Unrelated host `/tmp` files are not visible.
A checkout under `/tmp` stays accessible at its original path, because the `unshare` tier binds it back into the private `/tmp` and the Docker tier mounts it there.
`test/netns.test.ts` covers checkouts inside and outside `/tmp` with an inherited `TMPDIR` and `umask 002`, the private temporary workspace, hidden host files, loopback-only networking and the private-file permission checks.
On Linux, `scripts/netns.ts` first tries `unshare` with `ip` and `mount`, and the tests in that tier use the host's `tar`.
If that setup fails, as it can on Ubuntu 24.04 with AppArmor restrictions, the wrapper tries Docker with `--network none` and a private `/tmp`.
The Docker tier uses the Node and pnpm versions pinned in `scripts/netns.Dockerfile` and mounts the local pnpm store and metadata cache when present.
If neither tier is available, the wrapper prints `netns: skipped` with the reason and exits successfully without running the test workload.
Set `SSH_AXI_TEST_REQUIRE_NETNS=1` to make the wrapper print `netns: unavailable` and exit with status 2 instead.
`pnpm test:full` sets it only for its final `pnpm test:selective` step, so the full check fails when neither tier is available, while its earlier `pnpm test:wrapper` step skips the tests that need isolation unless the caller sets the variable.
The maintainer's merge gate requires `pnpm install --frozen-lockfile --config.confirm-modules-purge=false && pnpm test:full` to pass before an independent review.
Test preparation packs the local package and installs it offline into a clean prefix inside network isolation, reusing the project lockfile.
Run `pnpm install --frozen-lockfile` first to populate the local dependency store.
Before isolation starts, the test launcher resolves the locked dependencies in a temporary directory to fill any gaps in the pnpm metadata cache, without changing the project lockfile.
It contacts the package registry only for metadata the cache is missing.
If this preparation fails, the check stops with an error instead of starting the isolated test suite.
The package-contract checks verify the archive allowlist, installed bin help/version, and published admission entry points without an Artium fixture.
The default suite verifies a reproducible tarball installed into a clean prefix and explicitly skips Artium unless a fixture is provided.
`pnpm test:selective` is an alias for `SSH_AXI_TEST_REQUIRE_NETNS=1 pnpm test` and always runs the full test suite with required network isolation rather than a subset.

The opt-in journey requires an exported, admitted Artium fixture with its dependencies installed.
The Docker tier resolves a relative `ARTIUM_FIXTURE_ROOT` from the caller's working directory and makes the fixture available at its absolute path in the container.
The fixture harness seeds minimal pre-existing hosts directly in its disposable database and exercises administration changes through public administration; no fixture-seeding route exists in the product.

```sh
ARTIUM_FIXTURE_ROOT=/absolute/frozen-export pnpm verify:journey -- --slice B1.1
```

The journey slices are B1.1, B2.1, B2.2, B3.1, B3.2, B4.1, B4.2 and B4.3.
B1 and B2 slices run the fixture's admission suite without requiring later-stage conformance checks.
B3 slices run the admission suite and require connection-lifetime and recovery conformance.
B4 slices also run the rotation suite and require administration, sudo, audit and rotation conformance, retaining the B3 requirements.
With `ARTIUM_FIXTURE_ROOT` set, `pnpm test` defaults to the full B4.3 hosted requirements.
See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

### Releases

Merging the release-please pull request tags the release, and the release workflow publishes it to npm only after the merge gate checks pass on that exact commit.
Its `verify` job runs `pnpm test:full` with network isolation required and no publishing identity, and its `publish` job runs only if `verify` succeeds.
If `verify` fails, nothing is published, although the tag and GitHub release already exist.
Fix the cause on `main` in a commit that release-please releases, such as `fix:`, then merge the next release-please pull request to release again.
Use "Re-run failed jobs" on the release run only for a failure that did not come from the tagged code, because a re-run checks out the same commit.

## Security

No `SECURITY.md` is present yet; this is pending.

## License

MIT. See [`LICENSE`](LICENSE).
