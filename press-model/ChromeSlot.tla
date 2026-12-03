---- MODULE ChromeSlot ----
EXTENDS FiniteSets, TLC

W == {"a1", "a2", "b1"}
Profiles == {"A", "B"}
None == "none"
Closed == "closed"
Owner(w) == IF w = "b1" THEN "B" ELSE "A"
Other(p) == IF p = "A" THEN "B" ELSE "A"
WinsOf(p) == {w \in W : Owner(w) = p}

VARIABLES running, hidden, open, mini, fullScreen, front, cycProf, seen, lastIn, lastProf, landed, note, quiet, unseenMove
vars == <<running, hidden, open, mini, fullScreen, front, cycProf, seen, lastIn, lastProf, landed, note, quiet, unseenMove>>

Vis(p) == {w \in open \ mini : Owner(w) = p}
NormalVis(p) == Vis(p) \ fullScreen
Mins(p) == {w \in mini : Owner(w) = p}
OpenIn(p) == {w \in open : Owner(w) = p}

Quiet == [kind |-> "you", wasFront |-> FALSE, fromVis |-> 0, unseenEmpty |-> FALSE,
          targetHadVis |-> FALSE, targetHadAny |-> FALSE, chromeHadAny |-> FALSE,
          rememberedVisible |-> FALSE, landedRemembered |-> FALSE, wasHidden |-> FALSE,
          wantedProfile |-> None, fromLanded |-> FALSE, unseenMove |-> FALSE]

Land(w) == /\ front' = w
           /\ lastIn' = [lastIn EXCEPT ![Owner(w)] = w]
           /\ lastProf' = Owner(w)

ResyncMemory(w) ==
  /\ front' = w
  /\ lastIn' =
       IF unseenMove
         THEN [p \in Profiles |->
                 IF p = Owner(w) THEN w
                 ELSE IF lastIn[p] \in fullScreen THEN None
                 ELSE lastIn[p]]
         ELSE [lastIn EXCEPT ![Owner(w)] = w]
  /\ lastProf' = Owner(w)
  /\ unseenMove' = FALSE

Target(p) ==
  IF lastIn[p] \in Vis(p) /\ ~(unseenMove /\ lastIn[p] \in fullScreen)
    THEN lastIn[p]
  ELSE IF unseenMove /\ NormalVis(p) # {}
    THEN CHOOSE w \in NormalVis(p) : TRUE
  ELSE CHOOSE w \in Vis(p) : TRUE

Facts(q, wf) == [Quiet EXCEPT !.wasFront = wf, !.targetHadVis = (Vis(q) # {}),
                 !.targetHadAny = (OpenIn(q) # {}), !.chromeHadAny = (open # {}),
                 !.rememberedVisible = (lastIn[q] \in Vis(q)), !.wasHidden = hidden,
                 !.unseenMove = unseenMove]

EnterProfile(q, mk, kVis) ==
  /\ cycProf' = q
  /\ hidden' = FALSE
  /\ IF Vis(q) # {}
       THEN LET t == Target(q) IN
              /\ ResyncMemory(t) /\ seen' = {t} /\ open' = open /\ mini' = mini
              /\ note' = [mk EXCEPT !.kind = kVis, !.landedRemembered = (t = lastIn[q])]
     ELSE IF Mins(q) # {}
       THEN LET t == CHOOSE w \in Mins(q) : TRUE IN
              /\ ResyncMemory(t) /\ seen' = {t} /\ open' = open /\ mini' = mini \ {t}
              /\ note' = [mk EXCEPT !.kind = "restore"]
     ELSE LET t == CHOOSE w \in WinsOf(q) : TRUE IN
              /\ ResyncMemory(t) /\ seen' = {t} /\ open' = open \cup {t} /\ mini' = mini
              /\ note' = [mk EXCEPT !.kind = "open"]

ForwardProfile ==
  IF open \ mini # {}
    THEN IF lastProf # None /\ Vis(lastProf) # {} THEN lastProf
         ELSE Owner(CHOOSE w \in open \ mini : TRUE)
  ELSE IF mini # {}
    THEN IF lastProf # None /\ Mins(lastProf) # {} THEN lastProf
         ELSE Owner(CHOOSE w \in mini : TRUE)
  ELSE IF lastProf # None THEN lastProf ELSE "A"

LaunchProfile == IF lastProf # None THEN lastProf ELSE "A"

YouLaunchChrome ==
  /\ ~running
  /\ UNCHANGED quiet
  /\ fullScreen' = {}
  /\ unseenMove' = FALSE
  /\ LET q == LaunchProfile
          t == CHOOSE w \in WinsOf(q) : TRUE
     IN /\ running' = TRUE /\ hidden' = FALSE /\ cycProf' = q
        /\ Land(t) /\ landed' = t /\ seen' = {t} /\ open' = {t} /\ mini' = {}
        /\ note' = [Quiet EXCEPT !.kind = "launch", !.wantedProfile = q]

YouPress ==
  /\ running
  /\ UNCHANGED <<quiet, fullScreen>>
  /\ running' = TRUE
  /\ IF front # None /\ landed # None /\ front # landed
       THEN LET p == Owner(front) IN
              /\ ResyncMemory(front) /\ cycProf' = p
              /\ seen' = IF cycProf = p THEN seen \cup {front} ELSE {front}
              /\ open' = open /\ mini' = mini /\ hidden' = FALSE
              /\ note' = [Quiet EXCEPT !.kind = "keep"]
     ELSE IF front # None
       THEN LET p == Owner(front)
                s == IF cycProf = p THEN seen \cup {front} ELSE {front}
                u == Vis(p) \ s
            IN IF u # {}
                 THEN LET t == CHOOSE w \in u : TRUE IN
                        /\ ResyncMemory(t) /\ seen' = s \cup {t} /\ cycProf' = p
                        /\ open' = open /\ mini' = mini /\ hidden' = FALSE
                        /\ note' = [Quiet EXCEPT !.kind = "next", !.wasFront = TRUE,
                                    !.fromVis = Cardinality(Vis(p)), !.unseenEmpty = FALSE,
                                    !.fromLanded = TRUE]
                 ELSE EnterProfile(Other(p),
                        [Facts(Other(p), TRUE) EXCEPT !.fromVis = Cardinality(Vis(p)), !.unseenEmpty = TRUE,
                                                      !.fromLanded = TRUE],
                        "switch")
       ELSE EnterProfile(ForwardProfile,
              [Facts(ForwardProfile, FALSE) EXCEPT !.wantedProfile = ForwardProfile], "forward")
  /\ landed' = front'

YouCloseAWindow ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ \E w \in open :
       /\ open' = open \ {w} /\ mini' = mini \ {w}
       /\ fullScreen' = fullScreen \ {w}
       /\ front' = IF front = w THEN None ELSE front
       /\ landed' = IF landed = w THEN Closed ELSE landed
       /\ seen' = seen \ {w}
  /\ note' = Quiet
  /\ unseenMove' = (unseenMove \/ fullScreen # {})
  /\ UNCHANGED <<running, hidden, cycProf, lastIn, lastProf>>

YouMinimiseAWindow ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ \E w \in (open \ mini) \ fullScreen :
       /\ mini' = mini \cup {w}
       /\ front' = IF front = w THEN None ELSE front
  /\ note' = Quiet
  /\ unseenMove' = (unseenMove \/ fullScreen # {})
  /\ UNCHANGED <<running, hidden, open, fullScreen, cycProf, seen, lastIn, lastProf, landed>>

YouMakeFullScreen ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ ~hidden /\ front # None
  /\ fullScreen = {}
  /\ \E w \in (open \ mini) \ fullScreen :
       /\ fullScreen' = fullScreen \cup {w}
       /\ Land(w)
  /\ note' = Quiet
  /\ unseenMove' = TRUE
  /\ UNCHANGED <<running, hidden, open, mini, cycProf, seen, landed>>

YouSwitchToAnotherApp ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ front # None /\ front' = None /\ note' = Quiet
  /\ unseenMove' = (unseenMove \/ fullScreen # {})
  /\ UNCHANGED <<running, hidden, open, mini, fullScreen, cycProf, seen, lastIn, lastProf, landed>>

YouHideChrome ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ ~hidden /\ open # {}
  /\ hidden' = TRUE /\ front' = None /\ note' = Quiet
  /\ unseenMove' = (unseenMove \/ fullScreen # {})
  /\ UNCHANGED <<running, open, mini, fullScreen, cycProf, seen, lastIn, lastProf, landed>>

YouPause ==
  /\ UNCHANGED quiet
  /\ cycProf # None /\ cycProf' = None /\ seen' = {} /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, open, mini, fullScreen, front, lastIn, lastProf, landed, unseenMove>>

YouQuitChrome ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ running' = FALSE /\ hidden' = FALSE /\ open' = {} /\ mini' = {} /\ fullScreen' = {}
  /\ front' = None /\ cycProf' = None /\ seen' = {} /\ note' = Quiet
  /\ landed' = None /\ unseenMove' = FALSE
  /\ UNCHANGED <<lastIn, lastProf>>

YouOpenAWindow ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ ~hidden
  /\ \E w \in W \ open :
       /\ open' = open \cup {w}
       /\ Land(w)
  /\ note' = Quiet
  /\ unseenMove' = (unseenMove \/ fullScreen # {})
  /\ UNCHANGED <<running, hidden, mini, fullScreen, cycProf, seen, landed>>

Init ==
  /\ quiet = FALSE
  /\ running = FALSE /\ hidden = FALSE /\ open = {} /\ mini = {} /\ fullScreen = {} /\ front = None
  /\ cycProf = None /\ seen = {} /\ lastIn = [p \in Profiles |-> None] /\ lastProf = None
  /\ landed = None /\ note = Quiet /\ unseenMove = FALSE

YouOnlyPressFromNowOn == ~quiet /\ quiet' = TRUE /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, open, mini, fullScreen, front, cycProf, seen, lastIn, lastProf, landed, unseenMove>>

Next ==
  \/ YouOnlyPressFromNowOn
  \/ YouLaunchChrome \/ YouPress \/ YouCloseAWindow \/ YouMinimiseAWindow \/ YouMakeFullScreen
  \/ YouSwitchToAnotherApp \/ YouHideChrome \/ YouQuitChrome \/ YouOpenAWindow

Spec == Init /\ [][Next]_vars /\ WF_vars(YouPress \/ YouLaunchChrome)

EveryShowingWindowGetsVisited == \A w \in W : (quiet /\ w \in open \ mini) ~> (front = w)

PressKinds == {"launch", "next", "switch", "forward", "restore", "open", "keep"}
LeavingKinds == {"switch", "restore", "open"}

PressAlwaysLandsOnAWindow == note.kind \in PressKinds => (front \in open \ mini /\ ~hidden)
LeavesAProfileOnlyAfterVisitingAllItsWindows == (note.wasFront /\ note.kind \in LeavingKinds) => note.unseenEmpty
AOneWindowProfileMovesOn == (note.wasFront /\ note.fromVis = 1) => note.kind \in LeavingKinds
OpensANewWindowOnlyForAProfileWithNone == note.kind = "open" => ~note.targetHadAny
RestoresAMinimisedWindowOnlyWhenNoneIsVisible == note.kind = "restore" => ~note.targetHadVis
BringsYouBackToTheWindowYouLeft == ((note.kind = "switch" \/ (note.kind = "forward" /\ ~note.unseenMove)) /\ note.rememberedVisible) => note.landedRemembered
NeverOpensANewWindowWhileChromeHasOne == (~note.wasFront /\ note.kind = "open") => ~note.chromeHadAny
ReopensChromeInYourLastProfile == note.kind = "launch" => Owner(front) = note.wantedProfile
ComesBackToYourLastProfile == (note.kind = "forward" /\ ~note.unseenMove) => Owner(front) = note.wantedProfile
KeepsAWindowYouBroughtForward == (note.kind \in {"next", "switch"}) => note.fromLanded

ChartView == <<running, hidden, open, mini, front, IF front = None THEN {} ELSE (IF cycProf = Owner(front) THEN seen \cup {front} ELSE {front})>>
====
