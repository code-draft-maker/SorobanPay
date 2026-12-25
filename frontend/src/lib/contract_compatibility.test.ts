import {
  classifyContractSchemaVersion,
  SUPPORTED_CONTRACT_SCHEMA_VERSION,
} from './contract_compatibility';

describe('classifyContractSchemaVersion', () => {
  it('accepts the supported on-chain schema version', () => {
    expect(classifyContractSchemaVersion(SUPPORTED_CONTRACT_SCHEMA_VERSION)).toEqual({
      status: 'compatible',
      schemaVersion: SUPPORTED_CONTRACT_SCHEMA_VERSION,
    });
  });

  it.each([0, SUPPORTED_CONTRACT_SCHEMA_VERSION + 1])(
    'rejects unsupported schema version %i',
    (version) => {
      expect(classifyContractSchemaVersion(version)).toEqual({
        status: 'incompatible',
        schemaVersion: version,
      });
    },
  );

  it.each([undefined, null, '1', -1, 1.5])(
    'does not establish compatibility for invalid version %p',
    (version) => {
      expect(classifyContractSchemaVersion(version)).toEqual({
        status: 'unverified',
      });
    },
  );
});
