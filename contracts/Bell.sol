// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

library Move {
    error TransferFailed();

    function take(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0x23b872dd, from, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}

/// @notice Cash-session settlement. Tokens stay in the wallets until an order fills.
/// The New York session is computed from the block time. Early closes are treated as a full day.
contract Bell {
    uint256 public constant BURN = 1 ether;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    bytes32 private constant TYPEHASH = keccak256(
        "Order(address maker,address giveToken,uint256 giveAmount,address takeToken,uint256 takeAmount,uint64 expiry,uint256 nonce)"
    );
    bytes32 private constant DOMAIN_TYPE = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 private immutable DOMAIN;

    address public immutable token;
    mapping(address => uint256) public nonces;
    uint256 private entered;

    struct Order {
        address maker;
        address giveToken;
        uint256 giveAmount;
        address takeToken;
        uint256 takeAmount;
        uint64 expiry;
        uint256 nonce;
    }

    error ZeroAddress();
    error ZeroAmount();
    error SameToken();
    error Shut();
    error Expired();
    error BadNonce();
    error BadSig();
    error Reentered();

    event Filled(address indexed maker, address indexed taker, address giveToken, address takeToken, uint256 giveAmount, uint256 takeAmount);
    event Bumped(address indexed maker, uint256 nonce);

    modifier guard() {
        if (entered == 1) revert Reentered();
        entered = 1;
        _;
        entered = 0;
    }

    constructor(address token_) {
        if (token_ == address(0)) revert ZeroAddress();
        token = token_;
        DOMAIN = keccak256(abi.encode(
            DOMAIN_TYPE,
            keccak256("Bell"),
            keccak256("1"),
            block.chainid,
            address(this)
        ));
    }

    function clock(uint256 ts) public pure returns (
        bool open,
        uint256 year,
        uint256 month,
        uint256 day,
        uint256 weekday,
        uint256 minuteOfDay
    ) {
        bool dst = _isDst(ts);
        uint256 et = ts - (dst ? 4 hours : 5 hours);
        uint256 daysSince = et / 1 days;
        (year, month, day) = _civil(daysSince);
        weekday = (daysSince + 4) % 7;
        minuteOfDay = (et % 1 days) / 1 minutes;
        open = weekday >= 1 && weekday <= 5
            && minuteOfDay >= 9 * 60 + 30
            && minuteOfDay < 16 * 60
            && !_holiday(year, month, day);
    }

    function sessionOpenAt(uint256 ts) external pure returns (bool open) {
        (open,,,,,) = clock(ts);
    }

    function sessionOpen() external view returns (bool open) {
        (open,,,,,) = clock(block.timestamp);
    }

    function hashOrder(Order calldata o) public view returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(
            TYPEHASH, o.maker, o.giveToken, o.giveAmount, o.takeToken, o.takeAmount, o.expiry, o.nonce
        ));
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN, structHash));
    }

    /// @notice Cancel every signed order that still uses the current nonce.
    function bump() external guard {
        nonces[msg.sender] += 1;
        emit Bumped(msg.sender, nonces[msg.sender]);
    }

    /// @notice Fill a signed order. Burns 1 BELL from the maker. Both sides pull from wallets.
    function fill(Order calldata o, uint8 v, bytes32 r, bytes32 s) external guard {
        (bool open,,,,,) = clock(block.timestamp);
        if (!open) revert Shut();
        if (block.timestamp > o.expiry) revert Expired();
        if (o.giveAmount == 0 || o.takeAmount == 0) revert ZeroAmount();
        if (o.giveToken == address(0) || o.takeToken == address(0)) revert ZeroAddress();
        if (o.giveToken == o.takeToken) revert SameToken();
        if (o.nonce != nonces[o.maker]) revert BadNonce();
        address signer = ecrecover(hashOrder(o), v, r, s);
        if (signer != o.maker || signer == address(0)) revert BadSig();

        nonces[o.maker] = o.nonce + 1;
        Move.take(token, o.maker, DEAD, BURN);
        Move.take(o.giveToken, o.maker, msg.sender, o.giveAmount);
        Move.take(o.takeToken, msg.sender, o.maker, o.takeAmount);
        emit Filled(o.maker, msg.sender, o.giveToken, o.takeToken, o.giveAmount, o.takeAmount);
    }

    function _isDst(uint256 ts) private pure returns (bool) {
        (uint256 year,,,) = _utcDate(ts);
        uint256 startDay = _nth(year, 3, 0, 2);
        uint256 endDay = _nth(year, 11, 0, 1);
        uint256 start = _days(year, 3, startDay) * 1 days + 7 hours;
        uint256 end = _days(year, 11, endDay) * 1 days + 6 hours;
        return ts >= start && ts < end;
    }

    function _utcDate(uint256 ts) private pure returns (uint256 year, uint256 month, uint256 day, uint256 weekday) {
        uint256 daysSince = ts / 1 days;
        (year, month, day) = _civil(daysSince);
        weekday = (daysSince + 4) % 7;
    }

    function _holiday(uint256 y, uint256 m, uint256 d) private pure returns (bool) {
        if (_hits(y, m, d, y, 1, 1) || _hits(y, m, d, y + 1, 1, 1)) return true;
        if (_hits(y, m, d, y, 6, 19) || _hits(y, m, d, y, 7, 4) || _hits(y, m, d, y, 12, 25)) return true;
        if (m == 1 && d == _nth(y, 1, 1, 3)) return true;
        if (m == 2 && d == _nth(y, 2, 1, 3)) return true;
        if (m == 5 && d == _last(y, 5, 1)) return true;
        if (m == 9 && d == _nth(y, 9, 1, 1)) return true;
        if (m == 11 && d == _nth(y, 11, 4, 4)) return true;
        return _goodFriday(y, m, d);
    }

    function _hits(uint256 y, uint256 m, uint256 d, uint256 hy, uint256 hm, uint256 hd) private pure returns (bool) {
        uint256 wd = _weekday(hy, hm, hd);
        if (wd == 6) {
            (uint256 fy, uint256 fm, uint256 fd) = _shift(hy, hm, hd, false);
            return y == fy && m == fm && d == fd;
        }
        if (wd == 0) {
            (uint256 my, uint256 mm, uint256 md) = _shift(hy, hm, hd, true);
            return y == my && m == mm && d == md;
        }
        return y == hy && m == hm && d == hd;
    }

    function _goodFriday(uint256 y, uint256 m, uint256 d) private pure returns (bool) {
        (uint256 em, uint256 ed) = _easter(y);
        if (ed > 2) return m == em && d == ed - 2;
        return m == 3 && d == (ed == 1 ? 30 : 31);
    }

    function _easter(uint256 y) private pure returns (uint256 month, uint256 day) {
        uint256 a = y % 19;
        uint256 b = y / 100;
        uint256 c = y % 100;
        uint256 d = b / 4;
        uint256 e = b % 4;
        uint256 f = (b + 8) / 25;
        uint256 g = (b - f + 1) / 3;
        uint256 h = (19 * a + b - d - g + 15) % 30;
        uint256 i = c / 4;
        uint256 k = c % 4;
        uint256 l = (32 + 2 * e + 2 * i - h - k) % 7;
        uint256 m = (a + 11 * h + 22 * l) / 451;
        uint256 n = h + l - 7 * m + 114;
        month = n / 31;
        day = (n % 31) + 1;
    }

    function _nth(uint256 y, uint256 m, uint256 weekday, uint256 n) private pure returns (uint256) {
        uint256 wd1 = _weekday(y, m, 1);
        return 1 + ((7 + weekday - wd1) % 7) + (n - 1) * 7;
    }

    function _last(uint256 y, uint256 m, uint256 weekday) private pure returns (uint256 day) {
        day = _nth(y, m, weekday, 4);
        uint256 next = day + 7;
        if (next <= _dim(y, m)) day = next;
    }

    function _weekday(uint256 y, uint256 m, uint256 d) private pure returns (uint256) {
        return (_days(y, m, d) + 4) % 7;
    }

    function _shift(uint256 y, uint256 m, uint256 d, bool forward) private pure returns (uint256, uint256, uint256) {
        if (forward) {
            if (d < _dim(y, m)) return (y, m, d + 1);
            if (m == 12) return (y + 1, 1, 1);
            return (y, m + 1, 1);
        }
        if (d > 1) return (y, m, d - 1);
        if (m == 1) return (y - 1, 12, 31);
        return (y, m - 1, _dim(y, m - 1));
    }

    function _dim(uint256 y, uint256 m) private pure returns (uint256) {
        if (m == 1 || m == 3 || m == 5 || m == 7 || m == 8 || m == 10 || m == 12) return 31;
        if (m == 4 || m == 6 || m == 9 || m == 11) return 30;
        bool leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        return leap ? 29 : 28;
    }

    function _civil(uint256 unixDays) private pure returns (uint256 y, uint256 m, uint256 d) {
        uint256 z = unixDays + 719468;
        uint256 era = z / 146097;
        uint256 doe = z - era * 146097;
        uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        y = yoe + era * 400;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        d = doy - (153 * mp + 2) / 5 + 1;
        m = mp < 10 ? mp + 3 : mp - 9;
        if (m <= 2) y += 1;
    }

    function _days(uint256 y, uint256 m, uint256 d) private pure returns (uint256) {
        uint256 y1 = m <= 2 ? y - 1 : y;
        uint256 era = y1 / 400;
        uint256 yoe = y1 - era * 400;
        uint256 doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + d - 1;
        uint256 doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        return era * 146097 + doe - 719468;
    }
}

contract MockCoin {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (balanceOf[from] < amount || allowance[from][msg.sender] < amount) return false;
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}
