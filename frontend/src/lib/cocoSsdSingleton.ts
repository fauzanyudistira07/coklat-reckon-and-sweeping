// Shared singleton COCO-SSD loader so Drone A3 & all RECODA Bodycams
// reuse one TensorFlow.js model instance without duplicating WebGL/CPU memory.

export interface SharedDetectedObj {
  class: string;
  score: number;
  bbox: [number, number, number, number];
}

export interface SharedCocoModel {
  detect: (
    img: HTMLVideoElement | HTMLCanvasElement,
    maxNumBoxes?: number,
    minScore?: number
  ) => Promise<SharedDetectedObj[]>;
}

let modelPromise: Promise<SharedCocoModel> | null = null;

export function getSharedCocoSsdModel(): Promise<SharedCocoModel> {
  if (!modelPromise) {
    modelPromise = (async () => {
      const tf = await import("@tensorflow/tfjs");
      await tf.ready();
      const cocoSsd = await import("@tensorflow-models/coco-ssd");
      const loaded = await cocoSsd.load({ base: "lite_mobilenet_v2" });
      return loaded as SharedCocoModel;
    })().catch((err) => {
      modelPromise = null;
      throw err;
    });
  }
  return modelPromise;
}
