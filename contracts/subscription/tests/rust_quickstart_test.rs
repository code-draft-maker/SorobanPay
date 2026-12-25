use soroban_sdk::{testutils::Address as _, Address, Env};
use soroban_subscription_contract::{SubscriptionContract, SubscriptionContractClient};

#[test]
fn test_rust_quickstart_create_and_get_subscription_success() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(SubscriptionContract, ());
    let client = SubscriptionContractClient::new(&env, &contract_id);

    let subscriber = Address::generate(&env);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    let sub_id = client.create_subscription(&subscriber, &merchant, &token, &10_000_000, &2_592_000);
    let sub = client.get_subscription(&sub_id);

    assert_eq!(sub.amount, 10_000_000);
    assert_eq!(sub.interval_seconds, 2_592_000);
}

#[test]
#[should_panic]
fn test_rust_quickstart_get_missing_subscription_fails() {
    let env = Env::default();
    let contract_id = env.register(SubscriptionContract, ());
    let client = SubscriptionContractClient::new(&env, &contract_id);

    // Boundary/failure case: querying a non-existent subscription ID
    client.get_subscription(&999_999);
}

#[test]
#[should_panic]
fn test_rust_quickstart_create_subscription_without_auth_fails() {
    let env = Env::default();
    // Intentionally do not call env.mock_all_auths()
    let contract_id = env.register(SubscriptionContract, ());
    let client = SubscriptionContractClient::new(&env, &contract_id);

    let subscriber = Address::generate(&env);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);

    client.create_subscription(&subscriber, &merchant, &token, &10_000_000, &2_592_000);
}
