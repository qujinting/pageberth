declare module "ali-oss" {
  interface OSSOptions {
    region?: string;
    endpoint?: string;
    bucket?: string;
    accessKeyId: string;
    accessKeySecret: string;
    secure?: boolean;
    [key: string]: unknown;
  }
  export default class OSS {
    constructor(options: OSSOptions);
    put(name: string, file: Buffer | string | Uint8Array, options?: Record<string, unknown>): Promise<unknown>;
    get(name: string, options?: Record<string, unknown>): Promise<unknown>;
    delete(name: string, options?: Record<string, unknown>): Promise<unknown>;
    signatureUrl(name: string, options?: Record<string, unknown>): string;
  }
}
