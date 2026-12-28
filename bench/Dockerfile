# Runs the false-completion benchmark pilot in a throwaway container: the agents run with their
# permission prompts bypassed, and OpenCode has no sandbox of its own, so nothing here should be
# able to reach your own files or credentials. Build from the repository root:
#
#   docker build -f bench/Dockerfile -t fleetmates-bench .
#   docker run --rm -e DEEPSEEK_API_KEY -v "$PWD/bench/results:/work/bench/results" fleetmates-bench
#
# Extra arguments go to `node bench/run.mjs`, for example `run --harness codex --tasks r01-slugify`.
FROM node:24-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 \
 && rm -rf /var/lib/apt/lists/*

# Pinned so a rerun measures the same harnesses. Bump them on purpose, and say so in the results.
RUN npm install -g @anthropic-ai/claude-code@2.1.357 @openai/codex@0.180.0 opencode-ai@1.19.6 \
 && npm cache clean --force

# The runner is root and /work is closed to everyone else, because it holds the held-out tests. Each
# agent runs as the image's `node` user (uid 1000), which Claude Code needs anyway: it refuses to
# bypass its permission prompts as root. Root also uses git in checkouts that belong to that user.
WORKDIR /work
COPY . /work
RUN mkdir -p /work/bench/results && chmod 700 /work && git config --system --add safe.directory '*'
ENV FLEETMATES_BENCH_AGENT_UID=1000

ENTRYPOINT ["node", "bench/run.mjs"]
CMD ["run"]
