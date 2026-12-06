//! Test doubles for the STRK20 path: a plain ERC-20 and a mock privacy pool that
//! reproduces the pool's sandwich: withdraw to helper → privacy_invoke → pull the
//! returned OpenNoteDeposits back from the helper.
use starknet::ContractAddress;

#[starknet::interface]
pub trait IMockERC20<T> {
    fn mint(ref self: T, to: ContractAddress, amount: u256);
    fn approve(ref self: T, spender: ContractAddress, amount: u256) -> bool;
    fn transfer(ref self: T, recipient: ContractAddress, amount: u256) -> bool;
    fn transfer_from(
        ref self: T, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn balance_of(self: @T, account: ContractAddress) -> u256;
}

#[starknet::contract]
pub mod MockERC20 {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::{ContractAddress, get_caller_address};

    #[storage]
    struct Storage {
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
    }

    #[abi(embed_v0)]
    impl Impl of super::IMockERC20<ContractState> {
        fn mint(ref self: ContractState, to: ContractAddress, amount: u256) {
            self.balances.write(to, self.balances.read(to) + amount);
        }
        fn approve(ref self: ContractState, spender: ContractAddress, amount: u256) -> bool {
            self.allowances.write((get_caller_address(), spender), amount);
            true
        }
        fn transfer(ref self: ContractState, recipient: ContractAddress, amount: u256) -> bool {
            let from = get_caller_address();
            let b = self.balances.read(from);
            assert(b >= amount, 'MOCK: balance');
            self.balances.write(from, b - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            true
        }
        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let al = self.allowances.read((sender, spender));
            assert(al >= amount, 'MOCK: allowance');
            self.allowances.write((sender, spender), al - amount);
            let b = self.balances.read(sender);
            assert(b >= amount, 'MOCK: balance');
            self.balances.write(sender, b - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            true
        }
        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }
    }
}

#[starknet::interface]
pub trait IMockPool<T> {
    /// Simulates a STRK20 invoke: moves `amount` of `token` from the pool's own
    /// balance to `helper`, calls privacy_invoke, then pulls each returned deposit
    /// and credits it to `note_owner` (standing in for a private note).
    fn invoke(
        ref self: T,
        helper: ContractAddress,
        token: ContractAddress,
        amount: u256,
        calldata: Array<felt252>,
        note_owner: ContractAddress,
    ) -> u32;
    fn note_balance(self: @T, owner: ContractAddress, token: ContractAddress) -> u256;
}

#[starknet::contract]
pub mod MockPool {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::syscalls::call_contract_syscall;
    use starknet::SyscallResultTrait;
    use starknet::{ContractAddress, get_contract_address};
    use super::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
    use crate::anonymizer::OpenNoteDeposit;

    #[storage]
    struct Storage {
        notes: Map<(ContractAddress, ContractAddress), u256>,
    }

    #[abi(embed_v0)]
    impl Impl of super::IMockPool<ContractState> {
        fn invoke(
            ref self: ContractState,
            helper: ContractAddress,
            token: ContractAddress,
            amount: u256,
            calldata: Array<felt252>,
            note_owner: ContractAddress,
        ) -> u32 {
            if amount > 0 {
                assert(
                    IMockERC20Dispatcher { contract_address: token }.transfer(helper, amount),
                    'POOL: withdraw',
                );
            }
            let mut ret = call_contract_syscall(helper, selector!("privacy_invoke"), calldata.span())
                .unwrap_syscall();
            let deposits: Span<OpenNoteDeposit> = Serde::deserialize(ref ret).unwrap();
            let me = get_contract_address();
            let mut i = 0;
            while i < deposits.len() {
                let d = *deposits.at(i);
                let amt: u256 = d.amount.into();
                assert(
                    IMockERC20Dispatcher { contract_address: d.token }
                        .transfer_from(helper, me, amt),
                    'POOL: pull',
                );
                self
                    .notes
                    .write((note_owner, d.token), self.notes.read((note_owner, d.token)) + amt);
                i += 1;
            }
            deposits.len()
        }

        fn note_balance(
            self: @ContractState, owner: ContractAddress, token: ContractAddress,
        ) -> u256 {
            self.notes.read((owner, token))
        }
    }
}
