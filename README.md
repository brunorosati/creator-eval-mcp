# Creator Eval MCP

Can an analyst trust the metrics an AI extracts from an influencer campaign? This repository contains a live model comparison on public campaign reports and a deployed MCP server for inspecting creator-screening decisions.

## Live model results on real campaign reports

The inputs are short, attributed summaries of three U.S. Federal Trade Commission reports covering Lord & Taylor, Warner Bros. and Machinima. Each model extracts six fields twice per campaign, once with a short schema prompt and once with additional rules about scope. The inputs, prompts and expected fields were committed before inference. [Frozen inputs and scoring code](https://github.com/brunorosati/creator-eval-mcp/tree/4c2274fa075410f97be579f0212dbb57cfbf44b2/experiments/campaigns)

| Model | Prompt | Structurally valid | Entire record correct | Correct fields | Median latency |
|---|---|---:|---:|---:|---:|
| Qwen2.5-1.5B | minimal | 1/3 | 0/3 | 5/18 | 29.1 s |
| Qwen2.5-1.5B | rubric | 1/3 | 0/3 | 5/18 | 28.2 s |
| SmolLM2-1.7B | minimal | 3/3 | 1/3 | 9/18 | 22.2 s |
| SmolLM2-1.7B | rubric | 3/3 | 0/3 | 7/18 | 23.6 s |

[Qwen2.5-1.5B raw outputs](evidence/real-cpu/campaign-run.json) · [hosted run](https://github.com/brunorosati/creator-eval-mcp/actions/runs/51356817569)
[SmolLM2-1.7B raw outputs](evidence/real-smollm/campaign-run.json) · [hosted run](https://github.com/brunorosati/creator-eval-mcp/actions/runs/51359843398)

On the Warner Bros. case, Qwen's short prompt copied the 5.5 million view count into the engagement field. The longer prompt instead reported 123,456,789 engagements and put a string in a numeric field. The schema check caught the type error. Only comparison with the source catches a plausible number in the wrong field. [FTC account](https://www.ftc.gov/news-events/news/press-releases/2016/11/ftc-approves-final-order-requiring-warner-bros-disclose-payments-online-influencers)

Each invalid record scores zero on all six fields. Valid records are graded by exact field value, including null and platform casing. The sample comprises three selected historical reports, so the scores describe these exact cases. Latency is measured per call and excludes model loading. [Design, data and reproduction steps](experiments/campaigns/README.md)

## Try the deployed screening tool

[Open the live dashboard](https://creator-eval-mcp.vercel.app) · [View the screening report](https://creator-eval-mcp.vercel.app/report.json) · [Inspect the remote MCP transcript](evidence/sdk-remote.json)

**Try case CX-123.** Open the demo, select `CX-123` and click **Run screening tool**. The numeric filter qualifies the creator. The policy returns `review` and identifies `audience` as the missing observation.

## Screening policy regression tests

| Method | Matches with the expected decision | False qualifications |
|---|---:|---:|
| Numeric baseline | 16 / 36 | 15 / 26 |
| Policy rules | 36 / 36 | 0 / 26 |

All 36 profiles are fictional. Of the 36 expected decisions, 26 are review or disqualify. The last column counts how often a method incorrectly qualified one of those 26. The expected labels were authored for the screening policy. These results measure policy implementation. These fixtures provide no estimate of creator performance in the field.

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

A paid run requires both provider credentials and explicit opt-in. The runner records a reservation before each call and stops on provider or usage errors. It estimates charges using conservative per-token allowances and a shared US$5 budget. Before any paid run, review the planned costs and the providers’ current rates. See [the runner](scripts/paired.mjs). This 48-slot screening experiment has no live results in this release.

