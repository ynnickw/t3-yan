import { SecretProviderId, SecretProviderKind } from "@t3tools/contracts";
import { defineSecretProvider } from "@t3tools/secret-provider-core/shared/definition";
import * as Schema from "effect/Schema";

const REFERENCE = /^(pass:\/\/[\w-]+={0,2}\/[\w-]+={0,2})\/(email|username|password)$/u;

export function parseLoginReference(reference: string) {
  const match = REFERENCE.exec(reference);
  const item = match?.[1];
  const field = match?.[2];
  return item && (field === "email" || field === "username" || field === "password")
    ? { item, field }
    : undefined;
}

export const ProtonPassConfig = Schema.Struct({
  session: Schema.Literal("local-cli"),
});
export const isProtonPassConfig = Schema.is(ProtonPassConfig);

export const PROTON_PASS_PROVIDER_ID = SecretProviderId.make("proton-pass");

export const definition = defineSecretProvider({
  kind: SecretProviderKind.make("proton_pass"),
  label: "Proton Pass",
  configSchema: ProtonPassConfig,
  isReference: (reference) =>
    reference.length <= 1024 && parseLoginReference(reference) !== undefined,
  referencePlaceholder: "pass://vault-id/item-id/password",
  invalidReferenceMessage: "Use a Proton Pass reference like pass://vault-id/item-id/password.",
});

export const protonPassCliConfig = { session: "local-cli" } as const;
