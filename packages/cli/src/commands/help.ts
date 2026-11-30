import { colors } from "../utils/formatting.js";

export function printMainHelp(): void {
  console.log(`
${colors.bold(colors.cyan("RovixJS CLI"))} ${colors.dim("— Application Runner, Build Tooling & Code Generators")}

${colors.bold("Usage:")}
  rovix <command> [options]

${colors.bold("Available Commands:")}
  start                       Start the application (supports --watch, --debug, --prod)
  build                       Compile the application for production
  generate, g <type> <name>   Generate a new controller, route, service, repository, middleware, guard, validator, or feature
  doctor                      Inspect project configuration and dependencies
  inspect                     Statically scan workspace routes, features, DI tokens, and diagnostics
  protocol                    Display CLI protocol version and capabilities
  help                        Show help for rovix commands
  version                     Display installed CLI version

${colors.bold("Global Options:")}
  --help, -h                  Display help information
  --version, -v               Display version information

${colors.bold("Getting Started:")}
  rovix start --watch         Start development server with auto-restart
  rovix build                 Build application to dist/
  rovix start --prod          Start compiled production build
  rovix generate --help       View available generators and options
  rovix doctor                Run project health diagnostics
`);
}
