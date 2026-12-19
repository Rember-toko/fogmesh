"""Fine-tune D-FINE nano (Apache-2.0, DETR-family) on the MakeML pothole dataset and export to ONNX.

Runs on a laptop GPU (`DATA=<dataset dir> OUT=ml/pothole/out py ml/pothole/train.py`) or any CUDA machine
(add EXTRA_YOLO=<MWPD dir> for the multi-weather training data). Output (in $OUT):
  pothole.onnx      pixel_values[1,3,640,640] (RGB, 0..1, fixed size) -> logits[1,300,1], pred_boxes[1,300,4] (cx,cy,w,h, 0..1)
  metrics.json      mAP@0.5 / mAP@0.5:0.95 on a held-out 10 % split, clear and with synthetic fog
  samples/*.jpg     a few validation predictions

The exported model has the same I/O as onnx-community/dfine_n_coco-ONNX, so the browser runs both with one code path.
Data: andrewmvd/pothole-detection (665 images, PASCAL VOC boxes, DbCL v1.0, from MakeML).
"""
import json, os, random, subprocess, sys, time, glob, xml.etree.ElementTree as ET

os.environ.setdefault("USE_HUB_KERNELS", "NO")  # no optional kernel downloads from the Hub (rate limits, reproducibility)
ON_KAGGLE = os.path.exists("/kaggle/input")
if ON_KAGGLE:
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "-U", "transformers>=4.53", "onnx", "onnxruntime", "torchmetrics", "pycocotools"], check=True)

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageEnhance
from transformers import AutoImageProcessor, DFineForObjectDetection

SEED, EPOCHS, BATCH, SIZE = 7, int(os.environ.get("EPOCHS", 60)), int(os.environ.get("BATCH", 8)), 640
BASE = "ustc-community/dfine-nano-coco"
OUT = os.environ.get("OUT", "/kaggle/working")
os.makedirs(OUT, exist_ok=True)
random.seed(SEED); np.random.seed(SEED); torch.manual_seed(SEED)
dev = "cuda" if torch.cuda.is_available() else "cpu"
print("device", dev, torch.__version__)

# ---------------- data ----------------
roots = glob.glob(os.path.join(os.environ.get("DATA", "/kaggle/input"), "**", "annotations"), recursive=True)
assert roots, "dataset not mounted"
ann_dir = roots[0]; img_dir = os.path.join(os.path.dirname(ann_dir), "images")
items = []
for x in sorted(glob.glob(os.path.join(ann_dir, "*.xml"))):
    r = ET.parse(x).getroot()
    fn = r.findtext("filename"); p = os.path.join(img_dir, fn)
    if not os.path.exists(p): continue
    boxes = []
    for o in r.findall("object"):
        b = o.find("bndbox")
        x0, y0, x1, y1 = (float(b.findtext(k)) for k in ("xmin", "ymin", "xmax", "ymax"))
        if x1 - x0 > 2 and y1 - y0 > 2: boxes.append([x0, y0, x1, y1])
    if boxes: items.append((p, boxes))
random.shuffle(items)
n_val = max(30, len(items) // 10)
val, train = items[:n_val], items[n_val:]

# Optional extra training data: EXTRA_YOLO=<MWPD dir> adds its train split (YOLO labels, CC0-1.0, normal / rain / night).
# Its test and valid splits stay unseen, for ml/benchmarks/run.py. The MakeML held-out split above is unchanged.
if os.environ.get("EXTRA_YOLO"):
    for p in sorted(glob.glob(os.path.join(os.environ["EXTRA_YOLO"], "train", "images", "*.jpg"))):
        lp = p.replace(os.sep + "images" + os.sep, os.sep + "labels" + os.sep).rsplit(".", 1)[0] + ".txt"
        if not os.path.exists(lp): continue
        W, H = Image.open(p).size; boxes = []
        for line in open(lp):
            v = [float(t) for t in line.split()]
            if len(v) == 5: cx, cy, w, h = v[1:]
            elif len(v) > 5: xs, ys = v[1::2], v[2::2]; cx, cy, w, h = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, max(xs) - min(xs), max(ys) - min(ys)
            else: continue
            b = [(cx - w / 2) * W, (cy - h / 2) * H, (cx + w / 2) * W, (cy + h / 2) * H]
            if b[2] - b[0] > 2 and b[3] - b[1] > 2: boxes.append(b)
        if boxes: train.append((p, boxes))
print(f"images: train {len(train)}  val {len(val)}")

def fog(img: Image.Image, a: float) -> Image.Image:
    """Synthetic fog: blend toward a light grey veil and drop contrast (atmospheric scattering, roughly)."""
    veil = Image.new("RGB", img.size, (205, 208, 212))
    return Image.blend(ImageEnhance.Contrast(img).enhance(1 - 0.5 * a), veil, a)

def load(path, boxes, augment):
    img = Image.open(path).convert("RGB"); W, H = img.size
    bx = [b[:] for b in boxes]
    if augment:
        if random.random() < 0.5:
            img = img.transpose(Image.FLIP_LEFT_RIGHT); bx = [[W - b[2], b[1], W - b[0], b[3]] for b in bx]
        img = ImageEnhance.Brightness(img).enhance(random.uniform(0.7, 1.3))
        img = ImageEnhance.Contrast(img).enhance(random.uniform(0.7, 1.3))
        if random.random() < 0.35: img = fog(img, random.uniform(0.15, 0.55))
    return img, bx

proc = AutoImageProcessor.from_pretrained(BASE)
proc.size = {"height": SIZE, "width": SIZE}

def batchify(chunk, augment):
    imgs, anns = [], []
    for i, (p, b) in enumerate(chunk):
        img, bx = load(p, b, augment)
        imgs.append(img)
        anns.append({"image_id": i, "annotations": [{"bbox": [x0, y0, x1 - x0, y1 - y0], "category_id": 0, "area": (x1 - x0) * (y1 - y0), "iscrowd": 0} for x0, y0, x1, y1 in bx]})
    enc = proc(images=imgs, annotations=anns, return_tensors="pt")
    return enc["pixel_values"].to(dev), [{k: v.to(dev) for k, v in l.items()} for l in enc["labels"]]

# ---------------- model ----------------
model = DFineForObjectDetection.from_pretrained(BASE, id2label={0: "pothole"}, label2id={"pothole": 0}, ignore_mismatched_sizes=True).to(dev)
backbone = [p for n, p in model.named_parameters() if "backbone" in n]
rest = [p for n, p in model.named_parameters() if "backbone" not in n]
opt = torch.optim.AdamW([{"params": backbone, "lr": 2e-5}, {"params": rest, "lr": 2e-4}], weight_decay=1e-4)
steps = EPOCHS * ((len(train) + BATCH - 1) // BATCH)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[2e-5, 2e-4], total_steps=steps, pct_start=0.1)
scaler = torch.amp.GradScaler(enabled=dev == "cuda")

from torchmetrics.detection import MeanAveragePrecision

@torch.no_grad()
def evaluate(fog_a=0.0):
    model.eval(); m = MeanAveragePrecision(iou_type="bbox")
    for i in range(0, len(val), BATCH):
        chunk = val[i:i + BATCH]
        imgs = [Image.open(p).convert("RGB") for p, _ in chunk]
        if fog_a: imgs = [fog(im, fog_a) for im in imgs]
        enc = proc(images=imgs, return_tensors="pt").to(dev)
        out = model(**enc)
        res = proc.post_process_object_detection(out, threshold=0.0, target_sizes=[im.size[::-1] for im in imgs])
        m.update([{k: r[k].cpu() for k in ("boxes", "scores", "labels")} for r in res],
                 [{"boxes": torch.tensor(b, dtype=torch.float32), "labels": torch.zeros(len(b), dtype=torch.long)} for _, b in chunk])
    r = m.compute(); model.train()
    return {"map50": round(float(r["map_50"]), 4), "map": round(float(r["map"]), 4)}

best, best_state, t0 = -1.0, None, time.time()
model.train()
for ep in range(EPOCHS):
    random.shuffle(train); tot = 0.0
    for i in range(0, len(train), BATCH):
        px, labels = batchify(train[i:i + BATCH], augment=True)
        with torch.autocast(device_type="cuda", dtype=torch.float16, enabled=dev == "cuda"):
            loss = model(pixel_values=px, labels=labels).loss
        opt.zero_grad(set_to_none=True); scaler.scale(loss).backward()
        scaler.unscale_(opt); torch.nn.utils.clip_grad_norm_(model.parameters(), 0.1)
        scaler.step(opt); scaler.update(); sched.step(); tot += float(loss)
    if ep % 5 == 4 or ep == EPOCHS - 1:
        ev = evaluate()
        print(f"epoch {ep + 1}/{EPOCHS} loss {tot:.2f} val {ev} ({time.time() - t0:.0f}s)", flush=True)
        if ev["map50"] > best:
            best = ev["map50"]; best_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
model.load_state_dict(best_state)

metrics = {"base": BASE, "epochs": EPOCHS, "train_images": len(train), "val_images": len(val),
           "clear": evaluate(0.0), "fog_0.3": evaluate(0.3), "fog_0.5": evaluate(0.5), "train_seconds": round(time.time() - t0)}
print("metrics", metrics)
json.dump(metrics, open(f"{OUT}/metrics.json", "w"), indent=2)

# ---------------- samples ----------------
os.makedirs(f"{OUT}/samples", exist_ok=True)
model.eval()
with torch.no_grad():
    for k, (p, b) in enumerate(val[:6]):
        im = Image.open(p).convert("RGB")
        out = model(**proc(images=[im], return_tensors="pt").to(dev))
        r = proc.post_process_object_detection(out, threshold=0.4, target_sizes=[im.size[::-1]])[0]
        d = ImageDraw.Draw(im)
        for bx in b: d.rectangle(bx, outline=(0, 255, 0), width=2)
        for s, bx in zip(r["scores"], r["boxes"]):
            d.rectangle(bx.tolist(), outline=(255, 60, 60), width=3); d.text((bx[0] + 3, bx[1] + 3), f"{float(s):.2f}", fill=(255, 60, 60))
        im.save(f"{OUT}/samples/val{k}.jpg", quality=85)

# ---------------- ONNX export (same I/O as onnx-community/dfine_n_coco-ONNX) ----------------
class Wrap(torch.nn.Module):
    def __init__(self, m): super().__init__(); self.m = m
    def forward(self, pixel_values):
        o = self.m(pixel_values=pixel_values)
        return o.logits, o.pred_boxes

try:
    import onnx  # noqa: F401  (only needed by the exporter for onnxscript custom functions, which we don't use)
except Exception:  # e.g. blocked by Windows Application Control: skip that optional step
    from torch.onnx._internal.torchscript_exporter import onnx_proto_utils
    onnx_proto_utils._add_onnxscript_fn = lambda proto, custom_opsets: proto

# The sin/cos position embedding is computed in float64, which ONNX Runtime has no Cos/Sin kernel for. Use float32
# (difference is negligible) and export at the fixed 640x640 input size we always feed.
import transformers.models.d_fine.modeling_d_fine as mdf
def _pos_f32(height, width, embed_dim=256, temperature=10000, cls_token=False, device=None, dtype=torch.float32):
    d = embed_dim // 4
    omega = 1.0 / temperature ** (torch.arange(d, dtype=torch.float32, device=device) / d)
    gh, gw = torch.meshgrid(torch.arange(height, dtype=torch.float32, device=device), torch.arange(width, dtype=torch.float32, device=device), indexing="ij")
    eh, ew = gh.flatten().outer(omega), gw.flatten().outer(omega)
    pe = torch.cat([eh.sin(), eh.cos(), ew.sin(), ew.cos()], dim=1)
    if cls_token: pe = torch.cat([torch.zeros(1, embed_dim, device=device), pe], dim=0)
    return pe.to(dtype)
mdf.build_2d_sinusoidal_position_embedding = _pos_f32

wrap = Wrap(model.float().cpu().eval())
dummy = torch.rand(1, 3, SIZE, SIZE)
torch.onnx.export(wrap, (dummy,), f"{OUT}/pothole.onnx", input_names=["pixel_values"], output_names=["logits", "pred_boxes"],
                  opset_version=17, do_constant_folding=True, dynamo=False)

import onnxruntime as ort
s = ort.InferenceSession(f"{OUT}/pothole.onnx", providers=["CPUExecutionProvider"])
# parity on a real validation image, compared after the sigmoid (what the app thresholds on)
real = proc(images=[Image.open(val[0][0]).convert("RGB")], return_tensors="pt")["pixel_values"]
lo, bo = s.run(None, {"pixel_values": real.numpy()})
with torch.no_grad(): tl, tb = wrap(real)
sig = lambda a: 1 / (1 + np.exp(-a))
# Compare the sorted top-10 scores: query slots can come out in a different order (top-k ties), which is harmless.
# The real check is ml/pothole/eval_onnx.py, which scores the exported file on the held-out set.
k10 = lambda a: np.sort(sig(a)[0, :, 0])[::-1][:10]
diff = float(np.abs(k10(lo) - k10(tl.numpy())).max())
print("onnx", lo.shape, bo.shape, "max diff vs torch (sorted top-10 scores)", diff, "size MB", round(os.path.getsize(f"{OUT}/pothole.onnx") / 1e6, 1))
metrics["onnx_max_diff"] = diff
json.dump(metrics, open(f"{OUT}/metrics.json", "w"), indent=2)
