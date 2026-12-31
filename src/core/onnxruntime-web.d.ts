declare module 'onnxruntime-web' {
  export interface Tensor {
    readonly type: string;
    readonly dims: readonly number[];
    readonly data: Uint8Array | Float32Array | Int32Array | BigInt64Array | Uint16Array | Int8Array | Float64Array | boolean[];
    readonly size: number;
    dispose?: () => void;
  }

  export const Tensor: new (
    type: 'uint8' | 'float32' | 'int32' | 'int64' | 'float16' | 'bool',
    data: Uint8Array | Float32Array | Int32Array | BigInt64Array | Uint16Array | boolean[],
    dims?: readonly number[]
  ) => Tensor;

  export interface InferenceSession {
    readonly inputNames: readonly string[];
    readonly outputNames: readonly string[];
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
    release?: () => Promise<void>;
  }

  export namespace InferenceSession {
    export interface SessionOptions {
      executionProviders?: (string | { name: string })[];
      graphOptimizationLevel?: 'disabled' | 'basic' | 'extended' | 'all';
    }
    export function create(
      buffer: ArrayBufferLike | Uint8Array | string,
      options?: SessionOptions
    ): Promise<InferenceSession>;
  }

  export const env: {
    wasm: {
      numThreads?: number;
      proxy?: boolean;
      simd?: boolean;
      wasmPaths?: string | Record<string, string>;
    };
    webgpu?: Record<string, unknown>;
    logLevel?: 'verbose' | 'info' | 'warning' | 'error' | 'fatal';
  };
}
