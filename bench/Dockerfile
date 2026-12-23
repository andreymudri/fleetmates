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

# Not root: Claude Code refuses to bypass its permission prompts as root.
WORKDIR /work
COPY --chown=node:node . /work
RUN mkdir -p /work/bench/results && chown node:node /work/bench/results
USER node

ENTRYPOINT ["node", "bench/run.mjs"]
CMD ["run"]
