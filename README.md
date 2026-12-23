# Creator Eval MCP

[Open the live demo](https://creator-eval-mcp.vercel.app) · [Download the benchmark](https://creator-eval-mcp.vercel.app/report.json) · [Inspect the public MCP calls](evidence/sdk-remote.json)

A fragrance campaign needs to decide which creators to contact. Follower count and engagement can both look right even when the team has no evidence that the audience fits the brief. This project makes that missing evidence visible to a reviewer and exposes the decision to an MCP client.

**Try case CX-123.** Open the demo, select `CX-123` and click **Run screening tool**. The numeric filter qualifies the creator. The policy returns `review` and identifies `audience` as the missing observation.

## What the benchmark shows

| Method | Matches with the expected decision | False qualifications |
|---|---:|---:|
| Numeric baseline | 16 / 36 | 15 / 26 |
| Policy rules | 36 / 36 | 0 / 26 |

All 36 profiles are fictional. Of the 36 expected decisions, 26 are review or disqualify. The last column counts how often a method incorrectly qualified one of those 26. The expected labels were authored for the screening policy. These results measure policy implementation. Real creator performance and live LLM quality remain unmeasured.

## Reproduce locally

Use Node 22.9 or later in the 22.x series.

    npm ci --ignore-scripts
    npm test
    npm run eval
    npm run smoke
    npm run check:client -- stdio
    npm run check:client -- loopback
    npm start

Open http://127.0.0.1:3000. The server and the standard checks require no model keys. The official MCP SDK independently exercised all four tools over the public HTTPS transport. Claude Code discovered the four tools over local stdio. [Claude Code record](evidence/claude-discovery.json) · [Node 22 test log](evidence/node22-tests.txt)

    npm run check:client -- remote https://creator-eval-mcp.vercel.app/mcp

| Tool | What it returns |
|---|---|
| `list_cases` | IDs of the fictional profiles |
| `get_case` | Observations for one profile, excluding its label |
| `screen_case` | Decision, reason and cited values from the input |
| `evaluation_summary` | Aggregate metrics, holdout results and hashes |

## Architecture and limits

[`profiles.json`](data/profiles.json) contains observations. [The campaign policy](data/policy.md) defines qualification, disqualification and review. [The engine](src/engine.mjs) validates each profile and applies the rules. [The evaluator](src/eval.mjs) joins predictions to a separate gold file and computes the confusion matrix, macro F1 and false qualifications. The public endpoint serves a fixed synthetic dataset.

The [remote transcript](evidence/sdk-remote.json) records responses from the existing deployment. The code here adds stricter fixture parsing and a local paired evaluation runner. Both baselines produce the same 72 case-level traces as the published report. [Archive and deployed hashes](evidence/production-manifest.json)

## Optional provider experiment

`npm run compare` prints the plan offline. It pairs 12 reserved cases across OpenAI and Anthropic and the minimal and rubric prompts, for 48 slots. The rubric prompt receives the full campaign policy. The reserved split was authored with the rest of the dataset. [Frozen experiment plan](evidence/paired-plan.json)

A paid run requires both provider credentials and explicit opt-in. The runner records a reservation before each call and stops on provider or usage errors. It estimates charges using conservative per-token allowances and a shared US$5 budget. Before any paid run, review the planned costs and the providers’ current rates. See [the runner](scripts/paired.mjs). No paid run is included in the published benchmark.

