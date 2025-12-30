# DEX AMM Project

## Overview
This project implements a simplified Automated Market Maker (AMM) DEX inspired by Uniswap V2. It supports adding/removing liquidity, swapping between two ERC-20 tokens via the constant product formula, and a 0.3% trading fee that accrues to liquidity providers.

## Features
- Initial and subsequent liquidity provision
- Liquidity removal with proportional share calculation
- Token swaps using constant product formula (x * y = k)
- 0.3% trading fee for liquidity providers
- LP token minting and burning (tracked via `totalLiquidity` and `liquidity[address]`)

## Architecture
- `contracts/DEX.sol`: Core AMM logic with `addLiquidity`, `removeLiquidity`, `swapAForB`, `swapBForA`, and helper views. Uses OpenZeppelin `SafeERC20` and `ReentrancyGuard`.
- `contracts/MockERC20.sol`: Simple ERC-20 for testing and local deployment.
- `test/DEX.test.js`: Comprehensive Hardhat test suite covering liquidity, swaps, prices, fees, edge cases, and events.
- Dockerized environment for consistent compilation and testing.

## Mathematical Implementation

### Constant Product Formula
Pool maintains $k = x \times y$ where $x$ and $y$ are reserves of Token A and Token B. Swaps keep $k$ approximately constant while applying fees.

### Fee Calculation
Fee is 0.3%. Effective input used in swap math is $\text{amountInWithFee} = \text{amountIn} \times 997 / 1000$:

$$\text{amountOut} = \frac{\text{amountInWithFee} \times \text{reserveOut}}{\text{reserveIn} \times 1000 + \text{amountInWithFee}}$$

Fees remain in the pool, increasing $k$ and accruing value to LPs.

### LP Token Minting
- Initial provider: $\text{liquidityMinted} = \sqrt{\text{amountA} \times \text{amountB}}$.
- Subsequent providers: must match current price ratio. Mint: $\text{liquidityMinted} = \frac{\text{amountA} \times \text{totalLiquidity}}{\text{reserveA}}$.

## Setup Instructions

### Prerequisites
- Docker and Docker Compose installed
- Git

### Installation

1. Clone the repository:
```bash
git clone <your-repo-url>
cd dex-amm
```

2. Start Docker environment:
```bash
docker-compose up -d
```

3. Compile contracts:
```bash
docker-compose exec app npm run compile
```

4. Run tests:
```bash
docker-compose exec app npm test
```

5. Check coverage:
```bash
docker-compose exec app npm run coverage
```

6. Stop Docker:
```bash
docker-compose down
```

## Running Tests Locally (without Docker)
```bash
npm install
npm run compile
npm test
```

## Contract Addresses
If deployed to testnet, include addresses and explorer links here.

## Known Limitations
- Single pair support; multi-pair routing is out of scope.
- Price returned is integer division of reserves; for production, consider fixed-point math.
- Subsequent liquidity requires exact ratio; UX optimization (optimal amounts & refund) is not implemented.

## Security Considerations
- Uses `ReentrancyGuard` and `SafeERC20` for safe transfers.
- Validates inputs and preserves pool invariants.
- No owner/admin functions; permissionless by design.

## Implementation Details

### Initial Liquidity (First Provider)
$\text{liquidityMinted} = \sqrt{\text{amountA} \times \text{amountB}}$.

### Subsequent Liquidity Addition
- Must maintain existing price ratio: $\text{amountB}_{req} = (\text{amountA} \times \text{reserveB}) / \text{reserveA}$.
- LP minted proportionally: $\text{liquidityMinted} = (\text{amountA} \times \text{totalLiquidity}) / \text{reserveA}$.

### Liquidity Removal
- Withdraw proportional share:
  - $\text{amountA} = (\text{liquidityBurned} \times \text{reserveA}) / \text{totalLiquidity}$
  - $\text{amountB} = (\text{liquidityBurned} \times \text{reserveB}) / \text{totalLiquidity}$

### Token Swaps (with 0.3% fee)
- $\text{amountInWithFee} = \text{amountIn} \times 997$
- $\text{amountOut} = \frac{\text{amountInWithFee} \times \text{reserveOut}}{\text{reserveIn} \times 1000 + \text{amountInWithFee}}$

This ensures fee deduction before the swap math, and $k$ slightly increases with each trade.

## FAQ
- First liquidity provider sets initial price and receives $\sqrt{A\times B}$ LP.
- Subsequent additions require exact ratio (simpler approach used here).
- LP tokens are internal accounting via `liquidity` mapping.

## Verification Checklist
- Contracts compile: `docker-compose exec app npm run compile`
- Tests pass: `docker-compose exec app npm test`
- Coverage ≥ 80%: `docker-compose exec app npm run coverage`
- Docker setup works: `docker-compose up -d`
- Events and NatSpec present; security measures applied.
