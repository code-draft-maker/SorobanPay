#![cfg(test)]

use soroban_sdk::{testutils::Address as _, Address, Env};

use crate::{
    error::ContractError,
    storage::{DataKey, CURRENT_SCHEMA_VERSION},
    SubscriptionProtocol,
    SubscriptionProtocolClient,
};

fn migration_fixture() -> (Env, Address, Address, SubscriptionProtocolClient) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let outsider = Address::generate(&env);
    let contract_id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &contract_id);
    client.initialize(&admin);
    env.storage()
        .instance()
        .set(&DataKey::SchemaVersion, &(CURRENT_SCHEMA_VERSION - 1));
    (env, admin, outsider, client)
}

#[test]
fn failed_authorization_keeps_version_retryable_and_success_is_not_reapplied() {
    let (_env, admin, outsider, client) = migration_fixture();
    assert_eq!(client.get_schema_version(), CURRENT_SCHEMA_VERSION - 1);

    assert_eq!(
        client.try_migrate(&outsider),
        Err(Ok(ContractError::NotAdmin))
    );
    assert_eq!(
        client.get_schema_version(),
        CURRENT_SCHEMA_VERSION - 1,
        "a rejected migration must not advance the schema marker"
    );

    client.migrate(&admin);
    assert_eq!(client.get_schema_version(), CURRENT_SCHEMA_VERSION);

    assert_eq!(
        client.try_migrate(&admin),
        Err(Ok(ContractError::AlreadyMigrated)),
        "a retry after committed migration must be reported as already complete"
    );
    assert_eq!(client.get_schema_version(), CURRENT_SCHEMA_VERSION);
}
