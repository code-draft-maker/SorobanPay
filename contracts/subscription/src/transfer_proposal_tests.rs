#![cfg(test)]
use soroban_sdk::{testutils::{Address as _, Ledger}, token::StellarAssetClient, Address, Env};
use crate::{error::ContractError, SubscriptionProtocol, SubscriptionProtocolClient};

fn fixture() -> (Env, SubscriptionProtocolClient, Address, Address, Address, Address) {
    let env = Env::default(); env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);
    let admin = Address::generate(&env); let subscriber = Address::generate(&env);
    let old = Address::generate(&env); let new = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin).address();
    StellarAssetClient::new(&env, &token).mint(&subscriber, &100_000);
    let id = env.register(SubscriptionProtocol, ());
    let client = SubscriptionProtocolClient::new(&env, &id);
    client.subscribe(&subscriber, &old, &token, &1_000, &86_400, &false, &None);
    (env, client, subscriber, old, new, token)
}

#[test]
fn proposal_view_is_read_only_and_acceptance_moves_subscription() {
    let (env, client, subscriber, old, new, token) = fixture();
    let expiry = env.ledger().timestamp() + 600;
    client.propose_subscription_transfer(&subscriber, &old, &new, &expiry);
    let before = client.get_subscription(&subscriber, &old, &token).unwrap();
    let proposal = client.get_transfer_proposal(&subscriber, &old).unwrap();
    assert_eq!(proposal.new_merchant, new);
    assert_eq!(proposal.proposer, subscriber);
    assert_eq!(proposal.expires_at, expiry);
    assert_eq!(client.get_subscription(&subscriber, &old, &token).unwrap().amount, before.amount);
    client.accept_subscription_transfer(&subscriber, &old);
    assert!(client.get_subscription(&subscriber, &old, &token).is_none());
    assert!(client.get_subscription(&subscriber, &new, &token).is_some());
    assert!(client.get_transfer_proposal(&subscriber, &old).is_none());
}

#[test]
fn stale_terms_and_expired_proposals_are_rejected() {
    let (env, client, subscriber, old, new, _) = fixture();
    client.propose_subscription_transfer(&subscriber, &old, &new, &(env.ledger().timestamp() + 600));
    client.update_subscription(&subscriber, &old, &2_000, &86_400);
    assert!(matches!(client.try_accept_subscription_transfer(&subscriber, &old), Err(Ok(ContractError::TransferProposalStale))));
    env.ledger().with_mut(|l| l.timestamp += 601);
    assert!(matches!(client.try_accept_subscription_transfer(&subscriber, &old), Err(Ok(ContractError::TransferProposalExpired))));
}

#[test]
fn absent_and_rejected_proposals_are_not_visible() {
    let (_, client, subscriber, old, new, _) = fixture();
    assert!(client.get_transfer_proposal(&subscriber, &old).is_none());
    assert!(matches!(client.try_accept_subscription_transfer(&subscriber, &old), Err(Ok(ContractError::NoTransferProposal))));
    client.propose_subscription_transfer(&subscriber, &old, &new, &1_700_001_000);
    client.reject_subscription_transfer(&subscriber, &old);
    assert!(client.get_transfer_proposal(&subscriber, &old).is_none());
}
