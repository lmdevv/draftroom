import { homedir } from "node:os";
import { Effect, Schema } from "effect";
import { IpcMcpSetupRequest, IpcMcpSetupResponse } from "@draftroom/editor/mcp-relay-protocol";
import {
  applyAgentChange,
  inspectAllAgents,
  previewAgentChange,
  type AgentConfigEnvironment,
} from "./agent-config.ts";

const decodeMcpSetupRequest = Schema.decodeUnknownEffect(IpcMcpSetupRequest, {
  onExcessProperty: "error",
});

function currentAgentConfigEnvironment(cliPath: string): AgentConfigEnvironment {
  return {
    homeDir: homedir(),
    platform: process.platform,
    env: process.env,
    cliPath,
  };
}

/** Reject unauthorized renderer origins attempting to invoke MCP config writes. */
export function unauthorizedMcpSetupResponse(): IpcMcpSetupResponse {
  return IpcMcpSetupResponse.cases.SetupError.make({
    code: "InvalidRequest",
    message: "Unauthorized MCP setup request.",
  });
}

/** Handle validated renderer IPC requests for inspecting, previewing, and applying verified agent configs. */
export function handleMcpSetupIpc(
  payload: Schema.Json,
  cliPath: string,
): Promise<IpcMcpSetupResponse> {
  const configEnv = currentAgentConfigEnvironment(cliPath);

  const workflow = decodeMcpSetupRequest(payload).pipe(
    Effect.flatMap((request): Effect.Effect<IpcMcpSetupResponse> =>
      IpcMcpSetupRequest.match(request, {
        Inspect: (): Effect.Effect<IpcMcpSetupResponse> =>
          inspectAllAgents(configEnv).pipe(
            Effect.map((agents): IpcMcpSetupResponse =>
              IpcMcpSetupResponse.cases.Inspected.make({
                cliPath,
                agents: [...agents],
              }),
            ),
          ),
        Preview: ({ agentId, operation }): Effect.Effect<IpcMcpSetupResponse> =>
          previewAgentChange(configEnv, agentId, operation).pipe(
            Effect.match({
              onFailure: (error): IpcMcpSetupResponse =>
                IpcMcpSetupResponse.cases.SetupError.make({
                  code: error.code,
                  message: error.message,
                }),
              onSuccess: (preview): IpcMcpSetupResponse =>
                IpcMcpSetupResponse.cases.Previewed.make({ preview }),
            }),
          ),
        Apply: ({ agentId, operation, expectedHash }): Effect.Effect<IpcMcpSetupResponse> =>
          applyAgentChange(configEnv, agentId, operation, expectedHash).pipe(
            Effect.flatMap((result) =>
              inspectAllAgents(configEnv).pipe(
                Effect.map((agents): IpcMcpSetupResponse =>
                  IpcMcpSetupResponse.cases.Applied.make({
                    id: result.id,
                    configPath: result.configPath,
                    backupPath: result.backupPath,
                    changed: result.changed,
                    agents: [...agents],
                  }),
                ),
              ),
            ),
            Effect.catchTag("AgentConfigError", (error) =>
              Effect.succeed<IpcMcpSetupResponse>(
                IpcMcpSetupResponse.cases.SetupError.make({
                  code: error.code,
                  message: error.message,
                }),
              ),
            ),
          ),
      }),
    ),
    Effect.catchTag("SchemaError", () =>
      Effect.succeed(
        IpcMcpSetupResponse.cases.SetupError.make({
          code: "InvalidRequest",
          message: "Invalid MCP setup request.",
        }),
      ),
    ),
  );

  return Effect.runPromise(workflow);
}
