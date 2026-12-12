"""Turns YOUR trained models (.pkl) into one file the Android app can read: models.js

Run it on your computer (the same one where app.py works), from the folder that has models/ :

    python tools/export_models.py                 (reads  ./models/*.pkl)
    python tools/export_models.py path/to/models  (or give the folder)

It writes  app/src/main/assets/models.js  (when run from the project folder) and checks itself:
it prints [OK] only if the exported copy gives the SAME predictions as your real models.
"""
import json
import os
import sys

import joblib
import numpy as np
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "app", "src", "main", "assets", "models.js")
folder = sys.argv[1] if len(sys.argv) > 1 else "models"


def load(name):
    return joblib.load(os.path.join(folder, name))


def export_habit(model, features):
    """Model 1 is linear: prediction = intercept + sum(coef * feature). We read the numbers by probing the model."""
    n = len(features)

    def f(row):
        return float(model.predict(pd.DataFrame([row], columns=features))[0])

    base = f([0.0] * n)
    coef = []
    for i in range(n):
        e = [0.0] * n
        e[i] = 1.0
        coef.append(f(e) - base)
    rng = np.random.RandomState(0)
    worst = 0.0
    for _ in range(300):
        row = list(rng.uniform(0, 1, n) * np.array([1, 9, 15000, 80, 600, 10, 10, 1, 1][:n] + [1] * max(0, n - 9)))
        mine = base + sum(c * v for c, v in zip(coef, row))
        worst = max(worst, abs(mine - f(row)))
    if worst > 1e-6:
        raise SystemExit("[FAIL] Model 1 is not a plain linear model (max difference %.3g). Tell your helper." % worst)
    print("[OK] Model 1 exported. Max difference vs your model: %.2e" % worst)
    return {"features": list(features), "intercept": base, "coef": coef}


def flatten_xgb_tree(node, features):
    f, t, l, r, v = [], [], [], [], []

    def feat_index(name):
        if name in features:
            return features.index(name)
        if name.startswith("f") and name[1:].isdigit():
            return int(name[1:])
        raise SystemExit("[FAIL] unknown feature name in the tree: %s" % name)

    ids = {}

    def walk(nd):
        idx = len(f)
        ids[nd["nodeid"]] = idx
        f.append(-1); t.append(0.0); l.append(0); r.append(0); v.append(0.0)
        if "leaf" in nd:
            v[idx] = nd["leaf"]
        else:
            f[idx] = feat_index(nd["split"])
            t[idx] = float(np.float32(nd["split_condition"]))   # exactly the float32 XGBoost compares with
            kids = {c["nodeid"]: c for c in nd["children"]}
            l[idx] = walk(kids[nd["yes"]])
            r[idx] = walk(kids[nd["no"]])
        return idx

    walk(node)
    return {"f": f, "t": t, "l": l, "r": r, "v": v}


def eval_trees(trees, x, n_class, f32=True):
    out = [0.0] * n_class
    for tr in trees:
        n = 0
        while tr["f"][n] >= 0:
            val = np.float32(x[tr["f"][n]]) if f32 else x[tr["f"][n]]
            thr = np.float32(tr["t"][n]) if f32 else tr["t"][n]
            n = tr["l"][n] if val < thr else tr["r"][n]
        out[tr["c"]] += tr["v"][n]
    return out


def export_prod(model, meta):
    features = list(meta["features"])
    classes = {str(k): v for k, v in meta["classes"].items()}
    if not hasattr(model, "get_booster"):
        raise SystemExit("[FAIL] Model 2 is not an XGBoost model, so this exporter cannot read it.")
    booster = model.get_booster()
    n_class = len(model.classes_)
    dump = [json.loads(s) for s in booster.get_dump(dump_format="json")]
    if len(dump) % n_class != 0:
        raise SystemExit("[FAIL] unexpected number of trees (%d) for %d classes." % (len(dump), n_class))
    trees = []
    for i, d in enumerate(dump):
        tr = flatten_xgb_tree(d, features)
        tr["c"] = i % n_class                      # XGBoost stores the trees one class after another
        trees.append(tr)

    rng = np.random.RandomState(1)
    lo = np.array([3, 2, 1534, 0, 5, 0.0])
    hi = np.array([11, 13.5, 20224, 90, 800, 18.0])
    cols = ["sleep_hours", "screen_time_hours", "steps", "exercise_minutes", "caffeine_mg", "bedtime_num"]
    X = pd.DataFrame(lo + rng.rand(400, 6) * (hi - lo), columns=cols)[features]
    margin = model.predict(X, output_margin=True)
    leaf = np.array([eval_trees(trees, row, n_class) for row in X.values.astype(np.float32)])
    bias = np.median(margin - leaf, axis=0)
    spread = float(np.max(np.abs((margin - leaf) - bias)))
    if spread > 1e-3:
        raise SystemExit("[FAIL] could not match the raw scores (spread %.3g)." % spread)
    z = leaf + bias
    z = np.exp(z - z.max(axis=1, keepdims=True))
    mine = z / z.sum(axis=1, keepdims=True)
    real = model.predict_proba(X)
    worst = float(np.max(np.abs(mine - real)))
    agree = float(np.mean(mine.argmax(axis=1) == real.argmax(axis=1)))
    if worst > 1e-3 or agree < 0.999:
        raise SystemExit("[FAIL] exported Model 2 differs from the real one (max diff %.3g, same label %.1f%%)." % (worst, agree * 100))
    print("[OK] Model 2 exported (%d trees). Max probability difference: %.2e, same label on %.1f%% of 400 tests." % (len(trees), worst, agree * 100))
    return {"features": features, "classes": classes, "class_order": [int(c) for c in model.classes_],
            "mode": "lt", "f32": True, "bias": [float(b) for b in bias], "trees": trees}


def main():
    hf = list(load("habit_adherence_features.pkl"))
    out = {"standin": False, "habit": export_habit(load("habit_adherence_model.pkl"), hf),
           "prod": export_prod(load("productivity_model.pkl"), load("productivity_meta.pkl"))}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        fh.write("window.LH_MODELS = " + json.dumps(out, separators=(",", ":")) + ";\n")
    print("Wrote", os.path.normpath(OUT), "(%d KB)" % (os.path.getsize(OUT) // 1024))


if __name__ == "__main__":
    main()
