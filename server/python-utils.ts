import {existsSync} from "node:fs";
import {resolve} from "node:path";
const local = resolve(".venv",process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
export const PYTHON_EXECUTABLE = process.env.PYTHON_EXECUTABLE || (existsSync(local) ? local : (process.platform === "win32" ? "python" : "python3"));
export const DEFAULT_KERNEL_NAME = "python3";
