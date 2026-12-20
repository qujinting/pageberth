import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { VERSION } from "./config.js";

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

/**
 * Connect to the self-hosted SuperDoc MCP endpoint with an OAuth bearer token, then expose the
 * remote tools over stdio. Tool names, descriptions, JSON Schemas and annotations come from the
 * remote instance; the bridge itself has no document logic and stores no SuperDoc content.
 */
export async function runProxy(instance, authProvider) {
  const client = new Client({ name: "superdoc-mcp-bridge", version: VERSION });
  const transport = new StreamableHTTPClientTransport(new URL(instance.mcpUrl), { authProvider });
  process.stderr.write(`SuperDoc MCP：正在连接 ${instance.mcpUrl}\n`);
  await client.connect(transport);

  const listed = await client.listTools();
  const tools = Array.isArray(listed.tools) ? listed.tools : [];
  const server = new McpServer(
    { name: "SuperDoc Bridge", version: VERSION },
    { instructions: client.getInstructions() || "SuperDoc tools are provided by the connected self-hosted SuperDoc instance." },
  );

  let registered = 0;
  for (const tool of tools) {
    let inputSchema;
    try {
      // Keep the remote tool's JSON Schema as the advertised contract, and reuse it for local validation.
      inputSchema = fromJsonSchema(tool.inputSchema || { type: "object", properties: {} });
    } catch (err) {
      process.stderr.write(`SuperDoc MCP：跳过工具 ${tool.name}，其输入 schema 无法转换：${err instanceof Error ? err.message : String(err)}\n`);
      continue;
    }
    const config = {
      title: tool.title,
      description: tool.description || "",
      inputSchema,
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
    };
    server.registerTool(tool.name, config, async (args) => {
      try {
        return await client.callTool({ name: tool.name, arguments: args ?? {} });
      } catch (err) {
        if (err && typeof err === "object" && err.code === "MCP_CONNECTION_CLOSED") throw err;
        const message = err instanceof Error ? err.message : String(err);
        process.stderr.write(`SuperDoc MCP：调用 ${tool.name} 失败：${message}\n`);
        return { isError: true, ...textResult(`SuperDoc 工具调用失败：${message}`) };
      }
    });
    registered += 1;
  }
  if (!registered) {
    await client.close().catch(() => undefined);
    throw new Error("SuperDoc 实例没有返回任何可代理的 MCP 工具。请确认实例版本与授权范围。");
  }

  const stdio = new StdioServerTransport();
  await server.connect(stdio);
  process.stderr.write(`SuperDoc MCP：已连接，${registered} 个工具可通过本地 stdio 使用。\n`);

  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      process.stdin.off("end", finish);
      process.stdin.off("close", finish);
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      resolve();
    };
    process.stdin.on("end", finish);
    process.stdin.on("close", finish);
    process.on("SIGINT", finish);
    process.on("SIGTERM", finish);
  });
  await server.close().catch(() => undefined);
  await client.close().catch(() => undefined);
}
