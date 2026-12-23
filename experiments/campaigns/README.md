# Campaign evidence extraction

An influencer analytics system needs to keep views, unique reach and engagements separate. Published campaign reports also mix promised totals with observed counts for individual creators. These cases exercise those distinctions.

| Source | What an analyst can verify |
|---|---|
| [Lord & Taylor](https://www.ftc.gov/news-events/news/press-releases/2016/03/lord-taylor-settles-ftc-charges-it-deceived-consumers-through-paid-article-online-fashion-magazine) | 50 creators, 11.4 million people reached and 328,000 brand engagements. |
| [Warner Bros.](https://www.ftc.gov/news-events/news/press-releases/2016/11/ftc-approves-final-order-requiring-warner-bros-disclose-payments-online-influencers) | More than 5.5 million sponsored video views. Engagements are unspecified. |
| [Machinima](https://www.ftc.gov/news-events/news/press-releases/2015/09/xbox-one-promoter-settles-ftc-charges-it-deceived-consumers-endorsement-videos-posted-paid) | 19 million guaranteed views plus results for two individual endorsers. The aggregate observed total is unspecified. |

The model sees the authored summary and the prompt. Expected values live in a separate file and are loaded after inference. Both prompt variants use the same six fields. The rubric adds distinctions between unique reach, views, promises and campaign totals. Only a structurally valid response can receive field credit. Every missing or invented value, casing mismatch and invalid record remains in the denominator. The reference is manually authored from the cited reports. A reference value of null means the supplied text does not establish the field.

## Reproduce a CPU run

Use Python 3.11 and the package versions in the [workflow](../../.github/workflows/campaign-eval.yml). On GitHub Actions, open **Live campaign evidence evaluation**, choose **Run workflow** and select a model. To replay the recorded version locally, use its revision from the raw result. For example:

    MODEL_REVISION=989aa7980e4cf806f80c7fef2b1adb7bc71aa306 python experiments/campaigns/run.py --backend cpu --cpu-model Qwen/Qwen2.5-1.5B-Instruct --output Qwen2.5-1.5B-Instruct.json
    MODEL_REVISION=31b70e2e869a7173562077fd711b654946d38674 python experiments/campaigns/run.py --backend cpu --cpu-model HuggingFaceTB/SmolLM2-1.7B-Instruct --output SmolLM2-1.7B-Instruct.json

Decoding is greedy with a 180-token limit. Output files are created exclusively. Each record preserves prompt hash, raw text, latency and token usage. Errors are not retried. A completed run contains all six scheduled records.

## Scope

This is a small diagnostic of extracting already reported outcomes. The original articles are summarized before inference, historical publications can occur in pretraining, and a single author selected and labeled the three cases. Results do not estimate performance on current campaigns, predict sales or measure commercial model reliability. The separate [MCP screening dashboard](https://creator-eval-mcp.vercel.app) uses 36 fictional profiles to exercise its documented decision policy.
