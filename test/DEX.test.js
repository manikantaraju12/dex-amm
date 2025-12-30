const { expect } = require("chai");
const { ethers } = require("hardhat");

function sqrtBN(n) {
  // Integer sqrt via Babylonian method for ethers.BigNumber
  let x = n;
  let z = n.add(1).div(2);
  let y = n;
  while (z.lt(y)) {
    y = z;
    z = x.div(z).add(z).div(2);
  }
  return y;
}

describe("DEX", function() {
  let dex, tokenA, tokenB;
  let owner, addr1, addr2;

  beforeEach(async function() {
    [owner, addr1, addr2] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    tokenA = await MockERC20.deploy("Token A", "TKA");
    tokenB = await MockERC20.deploy("Token B", "TKB");

    const DEX = await ethers.getContractFactory("DEX");
    dex = await DEX.deploy(tokenA.address, tokenB.address);

    // Approve DEX to spend tokens for owner
    await tokenA.approve(dex.address, ethers.utils.parseEther("1000000"));
    await tokenB.approve(dex.address, ethers.utils.parseEther("1000000"));

    // Mint tokens and approve for addr1/addr2 where needed
    await tokenA.mint(addr1.address, ethers.utils.parseEther("100000"));
    await tokenB.mint(addr1.address, ethers.utils.parseEther("100000"));
    await tokenA.connect(addr1).approve(dex.address, ethers.utils.parseEther("1000000"));
    await tokenB.connect(addr1).approve(dex.address, ethers.utils.parseEther("1000000"));

    await tokenA.mint(addr2.address, ethers.utils.parseEther("100000"));
    await tokenB.mint(addr2.address, ethers.utils.parseEther("100000"));
    await tokenA.connect(addr2).approve(dex.address, ethers.utils.parseEther("1000000"));
    await tokenB.connect(addr2).approve(dex.address, ethers.utils.parseEther("1000000"));
  });

  describe("Liquidity Management", function() {
    it("should allow initial liquidity provision", async function() {
      const amountA = ethers.utils.parseEther("100");
      const amountB = ethers.utils.parseEther("200");
      await expect(dex.addLiquidity(amountA, amountB)).to.emit(dex, "LiquidityAdded");
      const [rA, rB] = await dex.getReserves();
      expect(rA).to.eq(amountA);
      expect(rB).to.eq(amountB);
      const lp = await dex.liquidity(owner.address);
      expect(lp).to.gt(0);
    });

    it("should mint correct LP tokens for first provider", async function() {
      const amountA = ethers.utils.parseEther("100");
      const amountB = ethers.utils.parseEther("200");
      await dex.addLiquidity(amountA, amountB);
      const expected = sqrtBN(amountA.mul(amountB));
      const total = await dex.totalLiquidity();
      const lpOwner = await dex.liquidity(owner.address);
      expect(total).to.eq(expected);
      expect(lpOwner).to.eq(expected);
    });

    it("should allow subsequent liquidity additions", async function() {
      const amountA1 = ethers.utils.parseEther("100");
      const amountB1 = ethers.utils.parseEther("200");
      await dex.addLiquidity(amountA1, amountB1);

      const amountA2 = ethers.utils.parseEther("50");
      const amountB2 = amountA2.mul(amountB1).div(amountA1);
      const totalBefore = await dex.totalLiquidity();
      const reserveA = (await dex.getReserves())[0];
      const expectedMint = amountA2.mul(totalBefore).div(reserveA);
      await expect(dex.addLiquidity(amountA2, amountB2)).to.emit(dex, "LiquidityAdded");
      const totalAfter = await dex.totalLiquidity();
      expect(totalAfter.sub(totalBefore)).to.eq(expectedMint);
    });

    it("should maintain price ratio on liquidity addition", async function() {
      const A1 = ethers.utils.parseEther("100");
      const B1 = ethers.utils.parseEther("200");
      await dex.addLiquidity(A1, B1);
      const A2 = ethers.utils.parseEther("10");
      const B2 = A2.mul(B1).div(A1);
      await dex.addLiquidity(A2, B2);
      const [rA, rB] = await dex.getReserves();
      expect(rB.mul(A1).div(rA)).to.eq(B1);
    });

    it("should allow partial liquidity removal", async function() {
      const A = ethers.utils.parseEther("100");
      const B = ethers.utils.parseEther("200");
      await dex.addLiquidity(A, B);
      const lp = await dex.liquidity(owner.address);
      const half = lp.div(2);
      await expect(dex.removeLiquidity(half)).to.emit(dex, "LiquidityRemoved");
      const lpAfter = await dex.liquidity(owner.address);
      expect(lpAfter).to.eq(lp.sub(half));
    });

    it("should return correct token amounts on liquidity removal", async function() {
      const A = ethers.utils.parseEther("100");
      const B = ethers.utils.parseEther("200");
      await dex.addLiquidity(A, B);
      const total = await dex.totalLiquidity();
      const burn = total.div(4);
      const expectedA = burn.mul(A).div(total);
      const expectedB = burn.mul(B).div(total);
      const tx = await dex.removeLiquidity(burn);
      const rcpt = await tx.wait();
      const ev = rcpt.events.find(e => e.event === "LiquidityRemoved");
      expect(ev.args.amountA).to.eq(expectedA);
      expect(ev.args.amountB).to.eq(expectedB);
    });

    it("should revert on zero liquidity addition", async function() {
      await expect(dex.addLiquidity(0, 1)).to.be.revertedWith("Zero amount");
      await expect(dex.addLiquidity(1, 0)).to.be.revertedWith("Zero amount");
    });

    it("should revert when removing more liquidity than owned", async function() {
      const A = ethers.utils.parseEther("10");
      const B = ethers.utils.parseEther("20");
      await dex.addLiquidity(A, B);
      const lp = await dex.liquidity(owner.address);
      await expect(dex.removeLiquidity(lp.add(1))).to.be.revertedWith("Insufficient LP");
    });
  });

  describe("Token Swaps", function() {
    beforeEach(async function() {
      await dex.addLiquidity(
        ethers.utils.parseEther("100"),
        ethers.utils.parseEther("200")
      );
    });

    it("should swap token A for token B", async function() {
      const amountIn = ethers.utils.parseEther("10");
      const balBBefore = await tokenB.balanceOf(owner.address);
      await expect(dex.swapAForB(amountIn)).to.emit(dex, "Swap");
      const balBAfter = await tokenB.balanceOf(owner.address);
      expect(balBAfter).to.gt(balBBefore);
    });

    it("should swap token B for token A", async function() {
      const amountIn = ethers.utils.parseEther("10");
      const balABefore = await tokenA.balanceOf(owner.address);
      await expect(dex.swapBForA(amountIn)).to.emit(dex, "Swap");
      const balAAfter = await tokenA.balanceOf(owner.address);
      expect(balAAfter).to.gt(balABefore);
    });

    it("should calculate correct output amount with fee", async function() {
      const [rA, rB] = await dex.getReserves();
      const amountIn = ethers.utils.parseEther("10");
      const expected = await dex.getAmountOut(amountIn, rA, rB);
      const tx = await dex.swapAForB(amountIn);
      const rcpt = await tx.wait();
      const ev = rcpt.events.find(e => e.event === "Swap");
      expect(ev.args.amountOut).to.eq(expected);
    });

    it("should update reserves after swap", async function() {
      const amountIn = ethers.utils.parseEther("5");
      const [rABefore, rBBefore] = await dex.getReserves();
      await dex.swapAForB(amountIn);
      const [rAAfter, rBAfter] = await dex.getReserves();
      expect(rAAfter).to.eq(rABefore.add(amountIn));
      expect(rBAfter).to.lt(rBBefore);
    });

    it("should increase k after swap due to fees", async function() {
      const amountIn = ethers.utils.parseEther("5");
      const [rA1, rB1] = await dex.getReserves();
      const k1 = rA1.mul(rB1);
      await dex.swapAForB(amountIn);
      const [rA2, rB2] = await dex.getReserves();
      const k2 = rA2.mul(rB2);
      expect(k2).to.gt(k1);
    });

    it("should revert on zero swap amount", async function() {
      await expect(dex.swapAForB(0)).to.be.revertedWith("Zero amount");
      await expect(dex.swapBForA(0)).to.be.revertedWith("Zero amount");
    });

    it("should handle large swaps with high price impact", async function() {
      const amountIn = ethers.utils.parseEther("80");
      const out = await dex.getAmountOut(amountIn, ...(await dex.getReserves()));
      expect(out).to.gt(0);
      await dex.swapAForB(amountIn);
      const [rA, rB] = await dex.getReserves();
      expect(rA).to.gt(0);
      expect(rB).to.gt(0);
    });

    it("should handle multiple consecutive swaps", async function() {
      for (let i = 0; i < 5; i++) {
        await dex.swapAForB(ethers.utils.parseEther("1"));
        await dex.swapBForA(ethers.utils.parseEther("1"));
      }
      const [rA, rB] = await dex.getReserves();
      expect(rA).to.gt(0);
      expect(rB).to.gt(0);
    });
  });

  describe("Price Calculations", function() {
    it("should return correct initial price", async function() {
      await dex.addLiquidity(
        ethers.utils.parseEther("100"),
        ethers.utils.parseEther("200")
      );
      const price = await dex.getPrice();
      expect(price).to.eq(2); // 200e18 / 100e18 = 2
    });

    it("should update price after swaps", async function() {
      await dex.addLiquidity(
        ethers.utils.parseEther("100"),
        ethers.utils.parseEther("200")
      );
      const price1 = await dex.getPrice();
      await dex.swapAForB(ethers.utils.parseEther("10"));
      const price2 = await dex.getPrice();
      expect(price2).to.not.eq(price1);
    });

    it("should handle price queries with zero reserves gracefully", async function() {
      const price = await dex.getPrice();
      expect(price).to.eq(0);
    });
  });

  describe("Fee Distribution", function() {
    it("should accumulate fees for liquidity providers", async function() {
      const A = ethers.utils.parseEther("100");
      const B = ethers.utils.parseEther("200");
      await dex.addLiquidity(A, B);
      await dex.swapAForB(ethers.utils.parseEther("10"));
      await dex.swapBForA(ethers.utils.parseEther("10"));
      const total = await dex.totalLiquidity();
      const burn = total;
      const tx = await dex.removeLiquidity(burn);
      const rcpt = await tx.wait();
      const ev = rcpt.events.find(e => e.event === "LiquidityRemoved");

      // At least one side should grow thanks to retained fees
      const grewOnAToken = ev.args.amountA.gt(A);
      const grewOnBToken = ev.args.amountB.gt(B);
      expect(grewOnAToken || grewOnBToken).to.eq(true);
    });

    it("should distribute fees proportionally to LP share", async function() {
      // owner and addr1 provide in ratio
      await dex.addLiquidity(ethers.utils.parseEther("100"), ethers.utils.parseEther("200"));
      await dex.connect(addr1).addLiquidity(ethers.utils.parseEther("50"), ethers.utils.parseEther("100"));
      await dex.swapAForB(ethers.utils.parseEther("10"));
      await dex.swapBForA(ethers.utils.parseEther("5"));
      const lpOwner = await dex.liquidity(owner.address);
      const lp1 = await dex.liquidity(addr1.address);
      const total = await dex.totalLiquidity();
      const burnOwner = lpOwner;
      const burn1 = lp1;
      const txO = await dex.removeLiquidity(burnOwner);
      const rcptO = await txO.wait();
      const evO = rcptO.events.find(e => e.event === "LiquidityRemoved");
      const tx1 = await dex.connect(addr1).removeLiquidity(burn1);
      const rcpt1 = await tx1.wait();
      const ev1 = rcpt1.events.find(e => e.event === "LiquidityRemoved");
      // Compare ratios of withdrawn amounts ~ LP shares
      const ratioA = evO.args.amountA.mul(ethers.BigNumber.from(1_000_000)).div(ev1.args.amountA);
      const ratioLP = lpOwner.mul(ethers.BigNumber.from(1_000_000)).div(lp1);
      const diff = ratioA.gte(ratioLP) ? ratioA.sub(ratioLP) : ratioLP.sub(ratioA);
      expect(diff).to.lte(ethers.BigNumber.from(2000));
    });
  });

  describe("Edge Cases", function() {
    it("should handle very small liquidity amounts", async function() {
      await dex.addLiquidity(1, 1);
      const lp = await dex.liquidity(owner.address);
      expect(lp).to.eq(1);
    });

    it("should handle very large liquidity amounts", async function() {
      // Owner has 1_000_000 * 10^18 tokens, so use a large amount within that limit
      const bigA = ethers.utils.parseEther("500000"); // 5e23
      const bigB = bigA.mul(2);
      await dex.addLiquidity(bigA, bigB);
      const [rA, rB] = await dex.getReserves();
      expect(rA).to.eq(bigA);
      expect(rB).to.eq(bigB);
    });

    it("should prevent unauthorized access", async function() {
      // addr1 can't remove owner liquidity
      await dex.addLiquidity(ethers.utils.parseEther("10"), ethers.utils.parseEther("20"));
      const lpOwner = await dex.liquidity(owner.address);
      await expect(dex.connect(addr1).removeLiquidity(lpOwner)).to.be.revertedWith("Insufficient LP");
    });
  });

  describe("Events", function() {
    it("should emit LiquidityAdded event", async function() {
      await expect(
        dex.addLiquidity(ethers.utils.parseEther("1"), ethers.utils.parseEther("2"))
      ).to.emit(dex, "LiquidityAdded");
    });

    it("should emit LiquidityRemoved event", async function() {
      await dex.addLiquidity(ethers.utils.parseEther("1"), ethers.utils.parseEther("2"));
      const lp = await dex.liquidity(owner.address);
      await expect(dex.removeLiquidity(lp)).to.emit(dex, "LiquidityRemoved");
    });

    it("should emit Swap event", async function() {
      await dex.addLiquidity(ethers.utils.parseEther("100"), ethers.utils.parseEther("200"));
      await expect(dex.swapAForB(ethers.utils.parseEther("5"))).to.emit(dex, "Swap");
      await expect(dex.swapBForA(ethers.utils.parseEther("5"))).to.emit(dex, "Swap");
    });
  });
});
