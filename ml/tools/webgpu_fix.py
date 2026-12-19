"""Make a D-FINE ONNX model run on ONNX Runtime Web's WebGPU backend.

Two ORT-Web WebGPU gaps, both rewritten without changing the maths (verified with ONNX Runtime CPU before writing):
1. MaxPool has no ceil_mode kernel. D-FINE's HGNetV2 stem uses MaxPool(k=2, s=1, ceil_mode=1); with stride 1 the
   output size is identical for floor and ceil, so ceil_mode is cleared.
2. MatMul with a 1-D right-hand side (D-FINE's distribution "integral", [N,33] x [33]) fails with "shared
   dimension does not match". An initializer is reshaped to [33,1]; a computed vector gets an Unsqueeze(-1).
   Either way a Squeeze restores the [N] output. Ranks of computed inputs are found by running the model once.

Usage: py ml/tools/webgpu_fix.py in.onnx out.onnx
Uses the `onnx` package if it imports; otherwise set ONNX_PB2_DIR to a folder holding a copy of onnx/onnx_ml_pb2.py
(pure Python, needs only `protobuf`), e.g. where Windows Application Control blocks onnx's native extension.
"""
import os, sys
import numpy as np, onnxruntime as ort

try:
    from onnx import onnx_ml_pb2 as pb
except Exception:
    sys.path.insert(0, os.environ["ONNX_PB2_DIR"]); import onnx_ml_pb2 as pb

src, dst = sys.argv[1], sys.argv[2]
m = pb.ModelProto(); m.ParseFromString(open(src, "rb").read())
changed = 0
for n in m.graph.node:
    if n.op_type != "MaxPool": continue
    attrs = {a.name: a for a in n.attribute}
    if "ceil_mode" in attrs and attrs["ceil_mode"].i == 1:
        strides = list(attrs["strides"].ints) if "strides" in attrs else [1, 1]
        if any(s != 1 for s in strides): sys.exit(f"{n.name}: ceil_mode with stride {strides} changes shapes; not safe to clear")
        attrs["ceil_mode"].i = 0; changed += 1
inits = {i.name: i for i in m.graph.initializer}
# 1-D initializers used as the right-hand side of a MatMul (several MatMuls can share one): reshape each once
vec = {n.input[1] for n in m.graph.node if n.op_type == "MatMul" and len(n.input) == 2 and n.input[1] in inits and len(inits[n.input[1]].dims) == 1}
for name in vec: inits[name].dims[:] = [inits[name].dims[0], 1]
# Computed right-hand sides: expose them as extra outputs, run once, and keep the ones that are 1-D.
x = np.random.default_rng(0).random((1, 3, 640, 640), dtype=np.float32)
probe_names = [n.input[1] for n in m.graph.node if n.op_type == "MatMul" and len(n.input) == 2 and n.input[1] not in inits]
computed = set()
if probe_names:
    probe = pb.ModelProto(); probe.CopyFrom(m)
    have = {o.name for o in probe.graph.output}
    for nm in probe_names:
        if nm not in have: probe.graph.output.append(pb.ValueInfoProto(name=nm))
    sess = ort.InferenceSession(probe.SerializeToString(), providers=["CPUExecutionProvider"])
    vals = sess.run(probe_names, {"pixel_values": x})
    computed = {nm for nm, v in zip(probe_names, vals) if np.ndim(v) == 1}
new_nodes, matmuls = [], 0
for n in m.graph.node:
    if n.op_type == "MatMul" and len(n.input) == 2 and (n.input[1] in vec or n.input[1] in computed):
        out = n.output[0]; tmp = out + "_col"
        axes = pb.TensorProto(name=out + "_axes", data_type=pb.TensorProto.INT64, dims=[1], int64_data=[-1])
        m.graph.initializer.append(axes)
        if n.input[1] in computed:  # [K] -> [K,1]
            col = n.input[1] + "_as_col_" + str(matmuls)
            new_nodes.append(pb.NodeProto(op_type="Unsqueeze", name=n.name + "_unsqueeze", input=[n.input[1], axes.name], output=[col]))
            n.input[1] = col
        n.output[0] = tmp
        sq = pb.NodeProto(op_type="Squeeze", name=n.name + "_squeeze", input=[tmp, axes.name], output=[out])
        new_nodes += [n, sq]; matmuls += 1
    else:
        new_nodes.append(n)
del m.graph.node[:]; m.graph.node.extend(new_nodes)
open(dst, "wb").write(m.SerializeToString())

a = ort.InferenceSession(src, providers=["CPUExecutionProvider"]).run(None, {"pixel_values": x})
b = ort.InferenceSession(dst, providers=["CPUExecutionProvider"]).run(None, {"pixel_values": x})
diff = max(float(np.abs(p - q).max()) for p, q in zip(a, b))
print(f"cleared ceil_mode on {changed} MaxPool node(s), rewrote {matmuls} 1-D MatMul(s); max output difference {diff:g}")
assert diff < 1e-4, "outputs changed"
