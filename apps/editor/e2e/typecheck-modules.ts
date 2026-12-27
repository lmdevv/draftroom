import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");

const linkedSource = `import type { ComponentProps } from "react";
type Props = Pick<ComponentProps<"div">, "style" | "className"> & Record<string, unknown>;
export const Button = ({ style }: Props) => <div style={style} />;
export const CardProps = Button;
export const React = Button;
export const MeshGradient = Button;
`;

/**
 * Compile exported component modules the way a codebase that receives them would.
 *
 * Modules import linked components from "./linked". The shader package is not installed here, so
 * its imports point at the same stub.
 *
 * @returns The compiler's report, empty when everything type checks.
 */
export async function typecheckModules(directory: string, modules: ReadonlyMap<string, string>) {
  const config = join(directory, "tsconfig.json");

  await Promise.all([
    writeFile(
      config,
      JSON.stringify({ extends: join(root, "apps/editor/tsconfig.json"), include: ["*.tsx"] }),
    ),
    writeFile(join(directory, "linked.tsx"), linkedSource),
    ...Array.from(modules, ([name, source]) =>
      writeFile(
        join(directory, name + ".tsx"),
        source.replace("@paper-design/shaders-react", "./linked"),
      ),
    ),
  ]);

  return new Promise<string>((report) => {
    execFile(
      join(root, "node_modules/.bin/tsc"),
      ["--noEmit", "--pretty", "false", "--project", config],
      (error, stdout, stderr) => {
        report(error === null ? "" : stdout + stderr + error.message);
      },
    );
  });
}
