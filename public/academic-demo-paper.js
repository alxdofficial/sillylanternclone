export const academicDemoId = 'story-studio-demo-academic-v2';

export const academicDemoSha256 = '371f75a9b73f3ad32ad65ab8bfb5b32c055626f859261b3ff4143c0c3c56de33';

export const academicDemoPaper = String.raw`\documentclass[11pt]{article}
\usepackage[margin=25mm]{geometry}
\usepackage{amsmath,booktabs,microtype,tikz,pgfplots}
\usepackage[hidelinks]{hyperref}
\usetikzlibrary{positioning,arrows.meta}
\pgfplotsset{compat=1.18}
\definecolor{inkblue}{HTML}{244D65}
\definecolor{inkteal}{HTML}{307E76}
\title{Listening on a Battery Budget\\[3pt]\large A Worked Example of Acoustic Wake-Up Gates}
\author{Story Studio demonstration manuscript}
\date{}
\begin{document}
\maketitle
\begin{abstract}
Small wearables must listen for rare acoustic events on a small battery. We describe an original worked example of an envelope-triggered wake-up gate. The gate runs the same classifier only when a cheap energy envelope signals a candidate event. On an illustrative paired indoor replay of 200 labelled segments (50 alarms), a mean-power model gives 100~mW for the always-on baseline and 68~mW for the gated policy, 32\% lower modelled power. Alarm recall was 46/50 for the baseline and 45/50 for the gated policy, which is 2 percentage points lower. One additional miss represents a quiet chime in the constructed replay. The replay is hypothetical and small, supports no statistical equivalence claim, and says nothing about outdoor reliability.
\end{abstract}

\section{Introduction}
Always-on acoustic sensing spends much of its energy on silence. If alarms are rare, a classifier that runs continuously consumes power while the room is quiet. We ask whether a low-cost envelope gate can separate quiet periods from candidate events, so that the classifier runs only after the gate wakes it.

The trade-off is that a gate can suppress quiet events that the classifier would have caught. We therefore report power and recall together. Power is a modelled quantity, and recall is a count on one replay. We do not merge them into a single score.

\section{Related Work}
Work on small-footprint audio and keyword spotting provides datasets and task framing for devices with tight budgets~\cite{warden2018}. Benchmarks for tiny machine learning stress that latency, energy and accuracy should be reported together~\cite{banbury2021}. Our example follows that reporting stance on a much smaller scale. It is a worked illustration of a gating policy, not a benchmark result.

\section{Design}
Figure~\ref{fig:pipeline} shows the pipeline. A microphone feeds an envelope detector, which is the gate. When the envelope exceeds a threshold, the gate wakes the same classifier used by the baseline. Otherwise the classifier stays off. Holding the classifier fixed isolates the effect of the gate.

We model mean power as an idle term plus an active term scaled by the classifier duty cycle $d$:
\begin{equation}
  \bar{P}(d) = P_{\mathrm{idle}} + d\,P_{\mathrm{active}},
  \label{eq:power}
\end{equation}
with $P_{\mathrm{idle}}=60$~mW and $P_{\mathrm{active}}=40$~mW. The baseline runs at $d=1$, so $\bar{P}=100$~mW. The gated policy runs at $d=0.20$, so $\bar{P}=60+0.20\times 40=68$~mW. An earlier entry of 66~mW used an idle term that was inconsistent with the stated 60~mW; with $P_{\mathrm{idle}}=60$~mW, a 40~mW active increment, and $d=0.20$, the correct value is 68~mW. The relative difference is $(100-68)/100=32\%$. Over one hour this is 100~mWh versus 68~mWh. We assume the gate's own draw is inside the idle term. We did not measure that separately.

\begin{figure}[htbp]
\centering
\begin{tikzpicture}[
  flow/.style={draw=inkblue!75,fill=inkblue!5,rounded corners=2pt,minimum height=1.01cm,
    text width=2.35cm,align=center,font=\small},
  arrow/.style={-{Latex[length=2mm]},thick,inkteal},
  lane/.style={font=\small\bfseries,text=inkblue,anchor=west}
]
\node[flow] (replay) at (0,0) {Fixed replay\\\footnotesize 200 labelled windows};
\node[lane] at (1.58,2.20) {Continuous policy};
\node[flow] (always) at (2.9,1.25) {Always awake\\\footnotesize $d=1$};
\node[flow] (base) at (6.08,1.25) {Classifier\\\footnotesize fixed weights};
\node[lane] at (1.58,-.28) {Triggered policy};
\node[flow,fill=inkteal!8] (gate) at (2.9,-1.28) {Envelope gate\\\footnotesize wake threshold};
\node[flow] (trigger) at (6.08,-1.28) {Same classifier\\\footnotesize assumed $d=0.20$};
\node[flow,fill=white,text width=2.1cm] (idle) at (6.08,-2.94) {Stay idle\\\footnotesize no inference};
\node[flow,text width=2.85cm] (ledger) at (9.60,0) {Paired comparison\\\footnotesize counts and mean power};
\draw[arrow] (replay.east) -- ++(.25,0) |- (always.west);
\draw[arrow] (replay.east) -- ++(.25,0) |- (gate.west);
\draw[arrow] (always) -- (base);
\draw[arrow] (gate) -- node[above,font=\scriptsize]{crosses} (trigger);
\draw[arrow,dashed] (gate.south) |- node[pos=.83,below,font=\scriptsize]{below} (idle.west);
\draw[arrow] (base.east) -- ++(.38,0) |- (ledger.west);
\draw[arrow] (trigger.east) -- ++(.38,0) |- (ledger.west);
\end{tikzpicture}
\caption{Paired replay design. Both paths use the same sequence and classifier. Only the triggered path can skip a classifier call. The ledger compares alarm detections against common labels and computes mean power from the assumed active fractions.}
\label{fig:pipeline}
\end{figure}

\section{Methods}
The replay uses 200 labelled segments from four indoor rooms, of which 50 contain alarms. Both policies process the same segments in the same order. The comparison is therefore paired. The 20\% duty cycle is an input to the model for this illustration. Figure~\ref{fig:sensitivity} shows how modelled power changes with $d$ under Eq.~\eqref{eq:power}. It is a consequence of the model, not an independent measurement.

\section{Results}
Table~\ref{tab:results} summarises the replay. Figure~\ref{fig:paired} gives the joint alarm outcomes that underlie the two recall counts.

\begin{table}[t]
\centering
\caption{Illustrative paired indoor replay (200 segments, 50 alarms).}
\label{tab:results}
\begin{tabular}{lccc}
\toprule
Policy & Modelled power (mW) & Alarms detected & Recall \\
\midrule
Always on & 100 & 46/50 & 92\% \\
Gated & 68 & 45/50 & 90\% \\
\bottomrule
\end{tabular}
\end{table}

The gated policy has 32\% lower modelled power. These are relative percentages of power. Recall is 2 percentage points lower, which is one alarm out of 50. In the stipulated replay, the gated policy retains all but one baseline detection. The additional miss is a quiet chime. We read this as a plausible failure mode of an envelope gate, since low-amplitude events may not cross the threshold. One miss is not enough to establish that mechanism.

The two quantities use different units and different bases, so the 32\% and the 2 points should not be subtracted or compared directly. The stipulated counts differ by one alarm. They do not show that recall is equivalent. A sample of 50 alarms with one change cannot support a statistical equivalence claim, and we ran no equivalence test.

\begin{figure}[htbp]
\centering
\begin{tikzpicture}
\begin{axis}[width=.78\linewidth,height=.38\linewidth,xmin=0,xmax=100,ymin=55,ymax=106,
  xlabel={Active duty cycle (\%)},ylabel={Mean power (mW)},ytick={60,68,80,100},
  axis lines=left, grid=major,grid style={gray!17},legend style={at={(.98,.04)},anchor=south east,draw=none,font=\small}]
\addplot[inkteal,very thick,domain=0:100,samples=2]{60+.4*x};
\addlegendentry{Triggered model}
\addplot[inkblue,dashed,thick,domain=0:100,samples=2]{100};
\addlegendentry{Continuous baseline}
\addplot[inkteal,only marks,mark=*,mark size=2.6pt,forget plot] coordinates {(20,68)};
\node[font=\footnotesize,anchor=west] at (axis cs:22,67) {20\% duty, 68 mW};
\end{axis}
\end{tikzpicture}
\caption{Sensitivity of the two-state mean-power model to active duty cycle. This plot varies duty cycle under fixed power assumptions. It does not model recall or measurement uncertainty.}
\label{fig:sensitivity}
\end{figure}


\begin{figure}[htbp]
\centering
\begin{tikzpicture}[
  cell/.style={draw=inkblue!55,rounded corners=2pt,minimum width=3.10cm,minimum height=1.12cm,
    align=center,font=\small},
  axislabel/.style={font=\small\bfseries,text=inkblue,align=center}
]
\node[axislabel] at (1.75,2.40) {Gated detects};
\node[axislabel] at (5.05,2.40) {Gated misses};
\node[axislabel,anchor=east] at (.06,1.54) {Baseline detects};
\node[axislabel,anchor=east] at (.06,.27) {Baseline misses};
\node[cell,fill=inkteal!13] at (1.75,1.54) {\Large 45\\Detected by both};
\node[cell,fill=orange!16] at (5.05,1.54) {\Large 1\\Quiet chime};
\node[cell,fill=inkblue!4] at (1.75,.27) {\Large 0\\Gated only};
\node[cell,fill=inkblue!4] at (5.05,.27) {\Large 4\\Missed by both};
\node[font=\small,text=inkblue] at (3.40,-.62) {50 stipulated alarm events};
\end{tikzpicture}
\caption{Paired alarm outcomes in the worked example. Rows sum to the continuous policy's 46 detections and four misses. Columns sum to the gated policy's 45 detections and five misses. The single off-diagonal event accounts for the two-percentage-point recall difference.}
\label{fig:paired}
\end{figure}

\section{Replication Procedure}
\begin{enumerate}
  \item Fix the classifier and its weights, and use them in both policies.
  \item Assemble labelled segments from several rooms, record which contain alarms, and fix the segment order.
  \item Choose the envelope threshold before the replay, and record it.
  \item Run the always-on policy and the gated policy on the same segments and hardware.
  \item Record per-segment detections and the classifier duty cycle $d$ for each policy.
  \item Compute modelled power from Eq.~\eqref{eq:power}. If possible, also measure energy directly and compare it with the model.
  \item Report counts of alarms detected, including which segments differ between policies.
\end{enumerate}

\section{Discussion}
\subsection{Limitations}
The example is hypothetical and small. It has four indoor rooms, 200 segments and 50 alarms, and all numbers are illustrative. Power is modelled rather than measured, and the 20\% duty cycle is assumed rather than derived from a wide range of environments. The gate's own consumption and wake-up transitions are not modelled separately. Recall differs by one alarm, which is too little to estimate the cost of gating or to show equivalence. The threshold was not tuned or varied, and we did not test other thresholds or noisy conditions. The evaluation cannot establish outdoor reliability, because outdoor wind, traffic and reverberation were not tested. The example therefore leaves outdoor recall and power open.

\section{Conclusion}
In this illustrative indoor replay, an envelope gate lowered modelled mean power from 100~mW to 68~mW, a 32\% reduction, and detected 45 of 50 alarms against 46 of 50 for the baseline. That is 2 percentage points lower recall, from one missed quiet chime. These results motivate a larger replication, with measured energy, more rooms and rare quiet events, and a threshold sweep. They do not support outdoor use or a claim of equal recall.

\section*{Reproducibility appendix}
The complete numerical inputs used in this example are the two power states (60 and 100 mW), an active fraction of 0.20, and two alarm detection counts (46 and 45) from 50 labelled alarms. To reproduce the plots, evaluate the mean-power expression at any active fraction between zero and one. To reproduce the recall comparison, divide both counts by 50 and subtract the two fractions. No recording, device measurement, or site visit is needed to reproduce these illustrative calculations.

\begin{thebibliography}{2}
\bibitem{warden2018} Pete Warden.
Speech Commands: A Dataset for Limited-Vocabulary Speech Recognition.
\textit{arXiv:1804.03209}, 2018.
\href{https://arxiv.org/abs/1804.03209}{Paper}.

\bibitem{banbury2021} Colby Banbury et al.
MLPerf Tiny Benchmark.
\textit{NeurIPS Datasets and Benchmarks}, 2021.
\href{https://datasets-benchmarks-proceedings.neurips.cc/paper_files/paper/2021/hash/da4fb5c6e93e74d3df8527599fa62642-Abstract-round1.html}{Paper}.
\end{thebibliography}
\end{document}
`;
