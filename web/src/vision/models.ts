import type { ModelSpec } from "./types";

const COCO = ["person", "bicycle", "car", "motorbike", "aeroplane", "bus", "train", "truck", "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "sofa", "pottedplant", "bed", "diningtable", "toilet", "tvmonitor", "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush"];

/** Road-relevant COCO classes and the group shown in the UI. Everything else is ignored. */
const ROAD: Record<string, string> = {
  person: "person", bicycle: "two-wheeler", motorbike: "two-wheeler", car: "car", bus: "bus", truck: "truck",
  cow: "animal", dog: "animal", horse: "animal", sheep: "animal", cat: "animal", elephant: "animal",
  "traffic light": "signal", "stop sign": "sign",
};

export const GROUP_STYLE: Record<string, { color: string; label: string }> = {
  car: { color: "#ffffff", label: "Car" },
  truck: { color: "#e5e5ea", label: "Truck" },
  bus: { color: "#e5e5ea", label: "Bus" },
  "two-wheeler": { color: "#d1d1d6", label: "Two-wheeler" },
  person: { color: "#ffd60a", label: "Person" },
  animal: { color: "#ff9f0a", label: "Animal" },
  signal: { color: "#8e8e93", label: "Signal" },
  sign: { color: "#8e8e93", label: "Sign" },
  pothole: { color: "#ff453a", label: "Pothole" },
};

export function modelSpecs(base: string): ModelSpec[] {
  return [
    {
      id: "road", url: `${base}/dfine-n-coco.onnx`, labels: COCO,
      groups: COCO.map((l) => ROAD[l] ?? l), keep: COCO.map((l) => l in ROAD),
    },
    { id: "pothole", url: `${base}/pothole-dfine-n.onnx`, labels: ["pothole"], groups: ["pothole"], threshold: 0.45, fixedSize: 640 },
  ];
}

export const MODEL_INFO = {
  road: { name: "Road users", detail: "D-FINE nano, COCO (Apache-2.0)", size: "15 MB" },
  pothole: { name: "Potholes", detail: "D-FINE nano fine-tuned by FogMesh on 600 MakeML images", size: "15 MB" },
};
