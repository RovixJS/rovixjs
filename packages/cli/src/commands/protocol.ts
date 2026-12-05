import { createProtocolHandshake } from "../protocol.js";
import { colors } from "../utils/formatting.js";

export function printProtocolHelp(): void {
  console.log(`
${colors.bold("Usage:")} rovix protocol [options]

${colors.bold("Description:")}
  Outputs the CLI protocol version, supported capabilities, commands,
  and code generator types for IDE and automation integrations.

${colors.bold("Options:")}
  --json           Output handshake in JSON format
  --help, -h       Display this help message
`);
}

export async function handleProtocolCommand(argv: readonly string[]): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    printProtocolHelp();
    return 0;
  }

  const jsonOutput = argv.includes("--json");
  const handshake = await createProtocolHandshake();

  if (jsonOutput) {
    console.log(JSON.stringify(handshake, null, 2));
    return 0;
  }

  console.log(
    `\n${colors.bold(colors.cyan("RovixJS CLI Protocol"))} ${colors.dim(`v${handshake.protocolVersion}`)}\n`,
  );
  console.log(`  CLI Version:         ${handshake.cliVersion}`);
  console.log(`  Protocol Version:    ${handshake.protocolVersion}`);
  console.log(`  Supported Versions:  ${handshake.supportedProtocolVersions.join(", ")}`);
  console.log(`  Commands:            ${handshake.commands.join(", ")}`);
  console.log(`  Generators:          ${handshake.generators.join(", ")}`);
  console.log(`  Styles:              ${handshake.styles.join(", ")}\n`);

  return 0;
}
