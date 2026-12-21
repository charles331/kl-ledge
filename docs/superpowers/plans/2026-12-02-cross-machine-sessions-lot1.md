# Cross-machine sessions, lot 1: messages and `who` across machines (plan)

Spec: `docs/superpowers/specs/2026-12-02-cross-machine-sessions-design.md`, with Guillaume's decisions D1–D8
(2026-12-02). This lot is §7's lot 1. Tasks (lot 2) and screens (lot 3) are out of scope.

## Decisions taken with the lead for this lot

- **The raw address in today's cards.** The address (`PC:Nova`, `VM:VM-test`) shows raw in the existing cards of Desktop,
  the phone and the TUI until lot 3. This is accepted (Guillaume, 2026-12-02), with no option to turn it off.
- **This machine's name.** It is kept in `~/.ledge/peers.json` (`name`, optional), and the default is the hostname
  reduced to `[A-Za-z0-9._-]{1,32}`.
  - It does not go in `machines.json`, because the fronts rewrite that file whole.
  - Lot 3's field will write it through a client message.
- **Identity pins.** They live in `peers.json` (`outbound[entryId]`), for the same reason. This deviates from spec
  §5.1, which places them in `machines.json`.
- **Accepting an identity change.** In this lot no screen accepts one: `who` shows the blocked machine, and lot 3 adds
  the choice. Until then the only way out is to remove the machine and add it again, which drops its waiting items with
  a notice.

## Shape

```
packages/protocol/src/peer.ts        frames, names, refusal codes FR/EN, peer.status
packages/ledge/src/daemon/remote/
  state.ts     peers.json + daemon-id: own name, pins, inbound peers, contacts (D4)
  outbox.ts    outbox.json: per-peer FIFO, 1000 messages, expiry (7 d out, 30 d in)
  seen.ts      peer-seen.json: receiver dedup on (daemonId, rid), kept 91 days
  link.ts      outbound link (ssh … ledge bridge --peer, classification) and inbound link (/peer WebSocket)
  hub.ts       addressing, send, receive, acks, notices, directory, status
packages/ledge/src/cli/bridge.ts     --peer: /peer on the local daemon, peer.* frames only
packages/ledge/src/cli/who.ts        MACHINE column, remote rows, --all-machines for --json
```

## Tasks (each one test first, then the code, then green)

1. **Protocol** (`packages/protocol/src/peer.ts`, `messages.ts`).
   - What it adds:
     - `PeerNameSchema` and `peerNameOf(hostname)`;
     - the frames `peer.hello`, `welcome`, `refused`, `item`, `ack`, `directory`;
     - the items `message` and `notice`;
     - `peer.status` (client) and `peer.status.result` (server);
     - the `held` outcome on `message.ack`;
     - the refusal codes with FR/EN texts and their args.
   - Tests: round-trips, refusals of bad names and oversized fields, every code having its FR and EN text.
2. **State** (`remote/state.ts`).
   - What it does:
     - the daemon-id is made once;
     - the name defaults to the hostname;
     - an outbound pin is set at the first welcome, and a different id is an identity change;
     - inbound peers are recorded;
     - contacts are recorded and checked within 30 days, against the time a reply was written;
     - it journals in a file.
   - Tests: each rule, plus a reload from disk.
3. **Outbox** (`remote/outbox.ts`).
   - What it does:
     - put, then the next item per peer in order;
     - ack removes an item;
     - at most 1000 messages per peer, with a refusal beyond (nothing dropped);
     - expiry: 7 days towards a declared machine, 30 days towards a declaring one, with a callback per expired item;
     - drop a peer's items (entry removed);
     - journaled, with `flush`.
4. **Receiver dedup** (`remote/seen.ts`). Keyed on (daemonId, rid) and stores the first ack, so a resend returns it.
   Prune after 91 days and past 20 000 pairs. Journaled.
5. **Mailbox**:
   - `submit(m, { sender })` takes a remote sender, typed with its address;
   - `fail` of a remote-sent message calls `remoteFailed(m, reason)` instead of a local notice;
   - no `sent` card for a remote sender.
   - Tests: the typed text carries `from="PC:Nova"` and the reply note `ledge send PC:Nova`; a failure goes to the
     callback.
6. **Link** (`remote/link.ts`).
   - Outbound:
     - spawn `ssh … "bash -lc 'exec ledge bridge --peer'"` with `peerSshArgs`;
     - classify:
       - exit 255 before any frame → `unreachable`;
       - `snapshot` first → `old` (its version);
       - `peer.refused` → `daemon-old` or `daemon-down`;
       - `peer.welcome` → `linked`;
       - anything else, or 60 s → `broken`;
     - backoff from 2 s up to 5 min.
   - Inbound: a WebSocket on `/peer`; the first frame must be `peer.hello` within 10 s, else close.
   - Tests use a fake spawn and a fake WebSocket.
7. **Bridge `--peer`** (`cli/bridge.ts`, `cli/main.ts`).
   - It opens `ws://127.0.0.1:<port>/peer` with the token and relays `peer.*` frames only, validated and bounded.
   - A refused upgrade (404/401) gives `peer.refused daemon-old`; ECONNREFUSED gives `daemon-down`.
   - Tests: against a real local server (new daemon) and one that refuses the path (old daemon).
8. **Server**: `/peer` accepted at the handshake. No snapshot or broadcast is sent on it, and it is handed to the hub.
   `peer.status` is answered. Test: a `/peer` connection never receives a snapshot.
9. **Hub** (`remote/hub.ts`), wired into `session.message` before the seat and mailbox routing.
   - **Addressing**: `local:` and own name; entry id, then label (a label containing `:` is reached by id only); the
     names of inbound daemons (`<name>-<6 chars of id>` when two share one); conflicts are refused, naming each address.
   - **Send**:
     - the outbox is flushed before answering;
     - with the link up, the answer waits for the ack (up to 2.5 s, inside the hook's 4 s): the remote's outcome, or
       `held` « transmis à VM, sans réponse encore »;
     - with the link down, the answer is `held` « VM n'est pas joignable ; il partira dès qu'elle le sera »;
     - a refusal that arrives late becomes a `<ledge-notice>` to the sender;
     - towards a declaring machine, D4's contact is checked when the reply is written;
     - an identity change, an old machine or a disabled entry is refused.
   - **Receive**:
     - a frame is accepted only on its own link;
     - dedup first;
     - the contact is checked on the declaring side, against the time the reply was written;
     - `mailbox.submit` with the remote sender;
     - the mail journal and the dedup journal are flushed before the ack is sent.
   - **Notices**: a remote-sent message that fails on the receiver goes back as a `notice` item, and the original side
     types it to the sender (checked against its contact).
   - **Directory**: a declared machine pushes its list (debounced) to the daemons linked in. A declaring machine's
     `who` shows it, stale while the link is down. A declared machine lists only its contacts.
   - **Unqualified names**: when a name is unknown here but exactly one linked machine has it, the refusal says where.
   - **Intercept**: a Claude `SendMessage` to a qualified name goes through Ledge, never native.
   - Tests: two hubs over an in-memory link (both directions, PC off then back on, resend dedup, contact refusal,
     identity change, expiry notice), and through the server with fake links.
10. **CLI**.
    - `ledge send`: the `held` line.
    - `refusalLine`: the new codes, FR/EN.
    - `ledge who`:
      - text: a MACHINE column once a remote machine is enabled, remote rows with their address, one line per machine
        without a fresh list;
      - `--json`: local rows by default, each with `address` and `machine`; `--all-machines` adds the remote rows
        (`stale` when old).
11. **Daemon wiring** (`daemon/index.ts`).
    - The hub starts with the machines list and follows `machines.set`.
    - At stop, the outbox, seen and state journals are flushed after mail and before keys.
12. **Docs.** `docs/guides/multi-machine.md` (the link, update every machine, the identity-change state), `docs/guides/ledge-guide.md`
    (`machine:session`, `who`). The spec's §5.1 note says the pins live in `peers.json`.
13. **Real SSH test.**
    - Two daemons on separate homes and ports, the « VM » being a container with sshd on an explicit `10.80.x.0/24`
      subnet, or failing that a second local sshd.
    - Cases: a message both ways, the PC side stopped and started again with the reply waiting, a 0.72.0 remote seen as
      too old.
    - Clean up afterwards.
