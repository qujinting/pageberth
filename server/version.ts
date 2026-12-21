import pkg from "../package.json" with { type: "json" };

/** 对外发布版本号的唯一来源；健康检查与 MCP 服务标识都从这里读取。 */
export const APP_VERSION: string = pkg.version;
