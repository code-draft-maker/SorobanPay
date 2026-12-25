#![cfg(test)]
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, Address, Env};
use crate::{error::ContractError, SubscriptionProtocol, SubscriptionProtocolClient};

#[test]
fn admin_transfer_remains_available_with_paused_subscription_and_updates_config_atomically() {
    let env = Env::default(); env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);
    let admin = Address::generate(&env); let next_admin = Address::generate(&env);
    let subscriber = Address::generate(&env); let merchant = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
    StellarAssetClient::new(&env, &token).mint(&subscriber, &10_000);
    let id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &id);
    client.initialize(&admin);
    client.subscribe(&subscriber, &merchant, &token, &1_000, &86_400, &false, &None);
    client.pause_subscription(&subscriber, &merchant, &None);
    client.transfer_admin(&admin, &next_admin).unwrap();
    assert_eq!(client.get_config().unwrap().admin, next_admin);
    assert!(matches!(client.try_set_max_amount(&admin, &2_000), Err(Ok(ContractError::NotAdmin))));
    client.set_max_amount(&next_admin, &2_000).unwrap();
    assert_eq!(client.get_config().unwrap().max_amount, 2_000);
}
