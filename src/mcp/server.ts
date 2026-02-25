/**
 * MCP server — exposes ariana-asset-api as tools to Ariana agents.
 *
 * Ariana agents run on Claude and communicate via the Model Context Protocol.
 * This server uses stdio transport so it can be spawned as a subprocess by
 * Ariana's agent runtime.
 *
 * Add to your Ariana MCP config:
 *   {
 *     "mcpServers": {
 *       "asset-api": {
 *         "command": "node",
 *         "args": ["/path/to/ariana-asset-api/dist/mcp/server.js"],
 *         "env": { "ASSET_API_URL": "http://localhost:3741" }
 *       }
 *     }
 *   }
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs/promises";
import path from "path";

const API_URL = process.env.ASSET_API_URL ?? "http://localhost:3741";

async function callApi(endpoint: string, options?: RequestInit): Promise<unknown> {
  const res = await fetch(`${API_URL}${endpoint}`, options);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function submitFile(
  filePath: string,
  outputFormat: string,
  endpoint: "/assets/from-video" | "/assets/from-image"
): Promise<unknown> {
  const buffer = await fs.readFile(filePath);
  const filename = path.basename(filePath);
  const blob = new Blob([buffer]);

  const form = new FormData();
  form.append("file", blob, filename);
  form.append("outputFormat", outputFormat);

  return callApi(endpoint, { method: "POST", body: form });
}

const server = new Server(
  { name: "ariana-asset-api", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "generate_sprite_from_video",
      description:
        "Remove the background from a video and convert it into game-ready sprites. " +
        "Returns a jobId — use check_asset_job to poll for completion and get the download URL.",
      inputSchema: {
        type: "object",
        properties: {
          filePath: {
            type: "string",
            description: "Absolute path to the input video file (MP4, MOV, WEBM)",
          },
          outputFormat: {
            type: "string",
            enum: ["spritesheet", "png_sequence", "gif", "webp", "lottie"],
            default: "spritesheet",
            description:
              "spritesheet = single PNG + JSON atlas (Phaser/Godot ready). " +
              "png_sequence = zip of frames. lottie = JSON animation.",
          },
        },
        required: ["filePath"],
      },
    },
    {
      name: "generate_sprite_from_image",
      description:
        "Remove the background from a static image and return a transparent PNG. " +
        "Returns a jobId — use check_asset_job to poll for completion.",
      inputSchema: {
        type: "object",
        properties: {
          filePath: {
            type: "string",
            description: "Absolute path to the input image (PNG, JPG, WEBP)",
          },
        },
        required: ["filePath"],
      },
    },
    {
      name: "check_asset_job",
      description:
        "Check the status of an asset generation job. " +
        "Returns status (pending | processing | done | failed) and, when done, the outputUrl.",
      inputSchema: {
        type: "object",
        properties: {
          jobId: { type: "string", description: "Job ID returned by generate_sprite_* tools" },
        },
        required: ["jobId"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    let result: unknown;

    if (name === "generate_sprite_from_video") {
      const { filePath, outputFormat = "spritesheet" } = args as {
        filePath: string;
        outputFormat?: string;
      };
      result = await submitFile(filePath, outputFormat, "/assets/from-video");
    } else if (name === "generate_sprite_from_image") {
      const { filePath } = args as { filePath: string };
      result = await submitFile(filePath, "png_sequence", "/assets/from-image");
    } else if (name === "check_asset_job") {
      const { jobId } = args as { jobId: string };
      result = await callApi(`/jobs/${jobId}`);
    } else {
      return {
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
        isError: true,
      };
    }

    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return {
      content: [{ type: "text", text: `Error: ${(err as Error).message}` }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[mcp] ariana-asset-api MCP server running via stdio");
