#![cfg(test)]
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient, Address, BytesN, Env, Vec};
use crate::{error::ContractError, storage::DataKey, SubscriptionProtocol, SubscriptionProtocolClient, MAX_MERCHANT_SUBSCRIPTIONS};

#[test]
fn full_merchant_index_rejects_new_subscription_without_partial_write() {
    let env = Env::default(); env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);
    let admin = Address::generate(&env); let merchant = Address::generate(&env);
    let subscriber = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin).address();
    StellarAssetClient::new(&env, &token).mint(&subscriber, &10_000);
    let id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &id);
    let mut full: Vec<BytesN<32>> = Vec::new(&env);
    for _ in 0..MAX_MERCHANT_SUBSCRIPTIONS {
        full.push_back(BytesN::from_array(&env, &[7; 32]));
    }
    env.storage().persistent().set(&DataKey::MerchantIndex(merchant.clone()), &full);
    let result = client.try_subscribe(&subscriber, &merchant, &token, &1_000, &86_400, &false, &None);
    assert!(matches!(result, Err(Ok(ContractError::MerchantSubscriptionLimitReached))));
    assert!(client.get_subscription(&subscriber, &merchant, &token).is_none());
}
