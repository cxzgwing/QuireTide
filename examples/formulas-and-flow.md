# 从公式到流程图

设样本为 $x_1, x_2, \ldots, x_n$，平均值记作 $\bar{x}$。点击公式或流程图可以直接修改原文，移开光标即可查看结果。

## 计算平均值

$$
\bar{x}=\frac{1}{n}\sum_{i=1}^{n}x_i
$$

## 数据处理流程

```mermaid
flowchart LR
  A([读取数据]) --> B{数据有效？}
  B -->|是| C[计算均值]
  B -->|否| D[标记异常]
  C --> E([汇总结果])
  D --> E
```

## 积分与矩阵

$$
\int_0^1 x^2\,dx=\left[\frac{x^3}{3}\right]_0^1=\frac{1}{3}
$$

$$
A=\begin{pmatrix}a & b \\ c & d\end{pmatrix}
\qquad \det A = ad - bc
$$

## 带回路的校验

```mermaid
graph TD
  Input[输入结果] --> Check{满足条件？}
  Check -->|通过| Output([发布结果])
  Check -->|未通过| Revise[修订数据]
  Revise --> Input
```

可使用 `Ctrl + /` 查看 Markdown 源码。工具栏的求和符号可以插入公式，旁边的分支图标可以插入流程图。
