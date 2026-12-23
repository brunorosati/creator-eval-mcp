"""Evaluate extraction from three sourced public reports. Gold is loaded after inference."""
import argparse
import hashlib
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
FIELDS = ["platform", "campaign_creator_count", "campaign_unique_reach", "campaign_engagements", "observed_campaign_views", "view_count_qualifier"]
PROMPT = ("Return only a JSON object with all these keys: " + ", ".join(FIELDS) +
          ". Values are integers or null except platform (lowercase platform name) and view_count_qualifier (exact, more_than, at_least or null). Use null for missing fields.")
RUBRIC = (" Extract campaign totals only. A reach counts unique people; a view is a play. "
          "A contractual minimum is not an observed view count. Do not sum a subset of endorsers "
          "or use their number as campaign size. If observed views are absent the qualifier is null.")
CPU_MODELS = ("Qwen/Qwen2.5-1.5B-Instruct", "HuggingFaceTB/SmolLM2-1.7B-Instruct")
def digest(data):
    return hashlib.sha256(data).hexdigest()

def load_cpu(model_id):
    import torch
    from huggingface_hub import model_info
    from transformers import AutoModelForCausalLM, AutoTokenizer
    revision = os.environ.get("MODEL_REVISION") or model_info(model_id).sha
    tokenizer = AutoTokenizer.from_pretrained(model_id, revision=revision)
    model = AutoModelForCausalLM.from_pretrained(model_id, revision=revision, torch_dtype=torch.float32, use_safetensors=True)
    model.eval()
    torch.set_num_threads(min(os.cpu_count() or 2, 4))
    def infer(messages):
        inputs = tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=True, return_tensors="pt")
        with torch.inference_mode():
            output = model.generate(inputs, attention_mask=torch.ones_like(inputs), do_sample=False, max_new_tokens=180)
        tokens = output[0, inputs.shape[-1]:]
        return {"raw":tokenizer.decode(tokens, skip_special_tokens=True), "model_returned":model_id,
                "input_tokens":int(inputs.shape[-1]), "output_tokens":int(len(tokens))}
    return model_id, revision, infer

def load_openai():
    model = "gpt-6.1-terra"
    def infer(messages):
        body = {"model":model, "messages":messages, "max_completion_tokens":180,
                "reasoning_effort":"none", "service_tier":"default", "store":False}
        key = os.environ.get("OPENAI_API_KEY")
        headers = {"Content-Type":"application/json"}
        if key: headers["Authorization"] = "Bearer " + key
        req = Request("https://api.openai.com/v1/chat/completions",data=json.dumps(body).encode(),headers=headers)
        with urlopen(req,timeout=45) as response:
            result = json.load(response)
        return {"raw":result["choices"][0]["message"]["content"],"model_returned":result["model"],
                "input_tokens":result["usage"]["prompt_tokens"],"output_tokens":result["usage"]["completion_tokens"]}
    return model, None, infer

def unique_pairs(pairs):
    values = dict(pairs)
    if len(values)!=len(pairs): raise ValueError("duplicate key")
    return values

def score(raw, target):
    try:
        obj = json.loads(raw, object_pairs_hook=unique_pairs)
        if not isinstance(obj,dict) or set(obj)!=set(FIELDS): raise ValueError("schema")
        for f in FIELDS[1:5]:
            if obj[f] is not None and (type(obj[f]) is not int or obj[f]<0): raise ValueError("number")
        if obj["platform"] is not None and not isinstance(obj["platform"],str): raise ValueError("platform")
        if obj["view_count_qualifier"] not in [None,"exact","more_than","at_least"]: raise ValueError("qualifier")
    except (ValueError, TypeError):
        return {"valid":False,"correct_fields":0,"mismatches":FIELDS}
    misses=[k for k in FIELDS if obj[k]!=target[k]]
    return {"valid":True,"correct_fields":len(FIELDS)-len(misses),"mismatches":misses}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--backend", choices=["cpu","openai"], default="cpu")
    parser.add_argument("--cpu-model", choices=CPU_MODELS, default=CPU_MODELS[0])
    parser.add_argument("--output", required=True)
    parser.add_argument("--confirm-spend",action="store_true")
    args=parser.parse_args()
    observations=json.loads((ROOT/"observations.json").read_text())
    if len(observations)!=3 or max(len(r["text"].encode()) for r in observations)>700: raise ValueError("Unexpected experiment size")
    if args.backend=="openai" and not args.confirm_spend: raise SystemExit("Paid execution requires --confirm-spend")
    output=Path(args.output)
    model, revision, infer=load_cpu(args.cpu_model) if args.backend=="cpu" else load_openai()
    run={"time_utc":datetime.now(timezone.utc).isoformat(),"backend":args.backend,"model":model,"revision":revision,
         "input_sha256":digest((ROOT/"observations.json").read_bytes()),"gold_sha256":digest((ROOT/"expected.json").read_bytes()),
         "workflow_run":os.environ.get("GITHUB_RUN_ID"),"commit":os.environ.get("GITHUB_SHA"),"rows":[]}
    # Exclusive creation prevents an interrupted or completed run from being overwritten.
    with output.open("x",encoding="utf-8") as f: json.dump(run,f)
    for case in observations:
        for variant,system in [("minimal",PROMPT),("rubric",PROMPT+RUBRIC)]:
            messages=[{"role":"system","content":system},{"role":"user","content":case["text"]}]
            began=time.perf_counter()
            row={"id":case["id"],"variant":variant,"prompt_sha256":digest(json.dumps(messages).encode())}
            try: row.update(infer(messages))
            except Exception as error:
                row["error"]=type(error).__name__
                run["rows"].append(row)
                output.write_text(json.dumps(run,indent=2))
                raise SystemExit("Provider failed; no retry")
            row["latency_ms"]=round(1000*(time.perf_counter()-began))
            run["rows"].append(row)
            output.write_text(json.dumps(run,indent=2))
    gold=json.loads((ROOT/"expected.json").read_text())
    for row in run["rows"]: row.update(score(row["raw"],gold[row["id"]]))
    run["summary"]={}
    for variant in ["minimal","rubric"]:
        rows=[r for r in run["rows"] if r["variant"]==variant]
        run["summary"][variant]={"requests":len(rows),"valid_json_records":sum(r["valid"] for r in rows),
            "exact_records":sum(r["correct_fields"]==len(FIELDS) for r in rows),
            "correct_fields":sum(r["correct_fields"] for r in rows),"field_count":len(rows)*len(FIELDS)}
    output.write_text(json.dumps(run,indent=2))
    print(json.dumps(run["summary"]))
if __name__=="__main__": main()

