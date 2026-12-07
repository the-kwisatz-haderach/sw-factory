---
status: accepted
---
# The agent session gets Docker through an unprivileged daemon, not a `docker()` sandbox

A target repo whose `## Checks` need Docker (tests that start Postgres through Testcontainers, say) can opt in with the repository variable `FACTORY_DOCKER=true`. The implementer then starts a rootless Docker daemon as `sbxdocker`, a runner user with no sudo (`scripts/setup-docker`), and the agent session's `bwrap()` sandbox (ADR 0001) gets only its socket and `DOCKER_HOST`. A container the agent starts, even a privileged one, is `sbxdocker` on the host: it can't read the runner's home or the environment of any runner process, so the job's GitHub and OIDC credentials stay out of reach. Only the implementer gets it, since only the implementer runs `## Checks`. It is off by default, and a dry run never gets it.

## Considered options

- **Switch the sandbox to Sandcastle's `docker()`.** Rejected. Running the agent in a container doesn't give it Docker: `docker()` (0.16.1) has no `privileged` or `runtime` option, so no daemon can run inside the container. Its documented route is to mount the host's Docker socket, which is root on the runner. And every target would have to supply an image with its toolchain, which ADR 0001 already rejected.
- **A Docker-in-Docker daemon in a sidecar container.** Rejected. Such a daemon must run privileged, and an agent that controls it can start a privileged container and reach the host. That is no better than mounting the host's socket.
- **Start the services a target needs on the runner, outside the sandbox.** The fallback, had the daemon failed the escape test. Each target would declare its services and change its tests to use an existing database when given one, and the agent couldn't start a service the target hadn't declared.
- **Opt in with an input on the stub's implementer job.** Rejected: `opt-in` counts a stub as current only if it matches the template, so a refresh would drop the input. Nor a file in the target repo, which an agent PR could add.

## Consequences

- Shown first by #92's prototype on `ubuntu-latest`, and since then by CI on every change (`src/agent-session.test.ts`). A privileged container with `--pid=host -v /:/host`, started from inside the sandbox, sees the runner's processes but can't read their environments, and can't read `/home/runner`. Setup adds about 5 s to a run.
- Two exposures that plain bwrap doesn't have are accepted. A container can read host files that every user can read (bwrap gives the agent a private `/tmp`; the runner keeps its credentials under `/home/runner`, which is mode 750). And it can see the host's command lines, as any user on the runner can. Both rely on the daemon being stopped, and every process of its user killed, right after the session, before any step that mints a token or puts one in a command line.
- The agent can pull and run any image and use the network from it, as it can already install packages.
- The sandbox's environment is the model token plus `DOCKER_HOST`, which is a path, not a credential.
- `scripts/setup-docker` works around the runner image: Docker's static rootless extras, a systemd user session for cgroup v2, its own XDG variables, and no inherited ACLs. A new image may need the list revisited; CI's live test is where it would show.
