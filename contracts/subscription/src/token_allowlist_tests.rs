#![cfg(test)]

use soroban_sdk::{testutils::{Address as _, Ledger}, Address, Env};

use crate::{
    error::ContractError, SubscriptionProtocol, SubscriptionProtocolClient,
    TOKEN_ALLOWLIST_DELAY_SECONDS,
};

fn setup() -> (Env, Address, Address, SubscriptionProtocolClient) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|ledger| ledger.timestamp = 1_000);
    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    let contract_id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &contract_id);
    client.initialize(&admin);
    (env, admin, token, client)
}

#[test]
fn proposal_is_visible_cancelled_and_can_be_rescheduled() {
    let (env, admin, token, client) = setup();
    let activates_at = env.ledger().timestamp() + TOKEN_ALLOWLIST_DELAY_SECONDS;
    let outsider = Address::generate(&env);
    assert_eq!(
        client.try_schedule_token_allowlist_change(&outsider, &token, &true, &activates_at),
        Err(Ok(ContractError::NotAdmin))
    );
    client.schedule_token_allowlist_change(&admin, &token, &true, &activates_at);
    let pending = client.get_pending_token_allowlist_change(&token).unwrap();
    assert!(pending.allowed);
    assert_eq!(pending.activates_at, activates_at);
    assert_eq!(pending.proposed_by, admin);

    client.cancel_token_allowlist_change(&admin, &token);
    assert!(client.get_pending_token_allowlist_change(&token).is_none());
    client.schedule_token_allowlist_change(&admin, &token, &true, &activates_at);
}

#[test]
fn activation_is_denied_before_and_allowed_at_the_inclusive_boundary() {
    let (env, admin, token, client) = setup();
    let activates_at = env.ledger().timestamp() + TOKEN_ALLOWLIST_DELAY_SECONDS;
    client.schedule_token_allowlist_change(&admin, &token, &true, &activates_at);

    env.ledger().with_mut(|ledger| ledger.timestamp = activates_at - 1);
    assert_eq!(
        client.try_activate_token_allowlist_change(&token),
        Err(Ok(ContractError::TokenChangeNotReady))
    );
    env.ledger().with_mut(|ledger| ledger.timestamp = activates_at);
    client.activate_token_allowlist_change(&token);
    assert!(client.is_token_allowed(&token));
    assert!(client.get_pending_token_allowlist_change(&token).is_none());
}

#[test]
fn first_activation_enables_deny_by_default_and_delay_is_enforced() {
    let (env, admin, token, client) = setup();
    let now = env.ledger().timestamp();
    assert!(client.is_token_allowed(&token), "legacy deployments start open");
    assert_eq!(
        client.try_schedule_token_allowlist_change(
            &admin,
            &token,
            &true,
            &(now + TOKEN_ALLOWLIST_DELAY_SECONDS - 1),
        ),
        Err(Ok(ContractError::TokenChangeDelayTooShort))
    );

    let activates_at = now + TOKEN_ALLOWLIST_DELAY_SECONDS;
    client.schedule_token_allowlist_change(&admin, &token, &true, &activates_at);
    assert_eq!(
        client.try_schedule_token_allowlist_change(&admin, &token, &false, &activates_at),
        Err(Ok(ContractError::TokenChangeAlreadyPending))
    );
    env.ledger().with_mut(|ledger| ledger.timestamp = activates_at);
    client.activate_token_allowlist_change(&token);

    let denied_token = Address::generate(&env);
    assert!(!client.is_token_allowed(&denied_token));
    let subscriber = Address::generate(&env);
    let merchant = Address::generate(&env);
    assert_eq!(
        client.try_subscribe(
            &subscriber,
            &merchant,
            &denied_token,
            &100,
            &86_400,
            &false,
            &None,
        ),
        Err(Ok(ContractError::TokenNotAllowed))
    );
    client.schedule_token_allowlist_change(&admin, &token, &false, &(activates_at + TOKEN_ALLOWLIST_DELAY_SECONDS));
    client.cancel_token_allowlist_change(&admin, &token);
    assert!(client.is_token_allowed(&token));
}
