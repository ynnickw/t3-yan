import { makeSecretProviderDefinitionRegistry } from "@t3tools/secret-provider-core/shared/definition";
import * as OnePassword from "@t3tools/secret-provider-onepassword/shared/definition";
import * as ProtonPass from "@t3tools/secret-provider-protonpass/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
  ProtonPass.definition,
]);
