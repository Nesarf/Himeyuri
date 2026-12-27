//! owned 的状态机：四种状态、三种动作、一张转移表。
//!
//! 2026-12-18 从 src/owned-state.mjs 的转移表迁来。输入输出都走小整数：
//! 状态码 0=不认识（原样交回） 1=空 2=满 3=关 4=移；
//! 动作码 0=不认识 1=关 2=放 3=取。
//! 交回一个打包数：新态码在高位、错码在低位；新态码 0 表示「原样保留输入的态」。
//! 错码：0 无错、1 已移、2 已关、3 已满、4 已空、5 未知动作。
//!
//! 字符串与映射表留在 JS 那一侧（src/owned-state.mjs），这一侧只做判定。

const 空: i32 = 1;
const 满: i32 = 2;
const 关: i32 = 3;
const 移: i32 = 4;

const 动作关: i32 = 1;
const 动作放: i32 = 2;
const 动作取: i32 = 3;

#[no_mangle]
pub extern "C" fn transition(state: i32, action: i32) -> i32 {
    // 移出去之后不能再动 —— use-after-move。排在最前，因为那是最早发生的错。
    if state == 移 {
        return (移 << 8) | 1;
    }
    if action == 动作关 {
        // 重复关是幂等的：运行期也不报，所以这里只记状态。
        return (关 << 8) | 0;
    }
    if state == 关 {
        return (关 << 8) | 2;
    }
    if action == 动作放 {
        if state == 满 {
            return (满 << 8) | 3;
        }
        return (满 << 8) | 0;
    }
    if action == 动作取 {
        if state == 空 {
            return (空 << 8) | 4;
        }
        return (空 << 8) | 0;
    }
    // 不认识的动作：态原样交回（新态码 0），错码 5。
    5
}
