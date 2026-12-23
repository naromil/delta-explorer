# Convenient Interaction of Canvas

*Written 2026-12-12*

This essay aims to define the boundary and detail of DEX's interaction. I will show my conceptual vision of the future "minimalist" apps, and my DEX's own trajectory, as boldly as I imagine them, as well as some practical tips on how to make DEX better in every corner. 

## Paradigm

To reduce the friction of migrating to my app, I will "downgrade" canvas to a vertical flow in most cases, but still addressing common pain points, probably through the presentation of a canvas. We need to decrease the use of mouse, especially its use in moving cards around arbitrarily, not needed for most information organization.

*downgrade linearly*: What I mean by "downgrade" is that the way of using DEX is similar to a vertical flow, except that it is truly on a canvas. The current message will be centered, cards with fixed width, main thread messages aligned sequentially, and scrolling and arrow keys used for moving the view up and down. The height of cards will be adjusted as the response is made (gets longer with the stream).

*main thread*: The main thread is the current vertical list of cards that consists a topic that we are engaged on. The main card is the card that we are (or are supposed to be) currently reading. For main card with multiple branches, there will be one branch switched on currently, and that will be in the thread. The main card's expansions are excluded from the thread. The ancestors of the main card are always in the thread, including through an expansion relationship.

*branches*: For branches after the current (not including expansions), there will be a one that is current on and that will be the successive main stream. The older branches can be in titles and stacked on the left of the current branch and the newer on the right. Branch title bars should have different appearances than expansions.

*expansions*: Expansions are the subtopics that discuss one selection from a message in detail. All expansions unless they enter the current thread should be in titles only. They should keep a distance from the main card just like comments, and be placed to the left or right based on the real-time traffics of each side. They should ideally be at the same vertical level as the selection, but can be padded and sorted by their order in the text, if too many are around. When the main card is an expansion, it should be visually stacked onto its parent and just below the expanded selection. If there are multiple layers of expansions from the outmost layer, we can stack all of them together in order.

*transform*: We add a new feature: Transform. When a selection, besides Expand (I have the intention of deleting all expand presets except the custom question one, and entering empty question will evoke the default expand we have now) and Highlight, there is a Transform option (the selection might be much bigger than expand and highlight here). Transform will make edits on the original message, including deleting completely. The default action (empty message) is to simplify the selection. Another opportunity to personalize.

*marks*: The guided learning pieces. They should elicit something in the original texts or in the great detail that the current responses didn't cover on the subject. Currently they were frequently unnecessary additional questions that can be addressed through thinking. We want more information. For "Explore," we can just elicit more information from the topic when proposing questions. For "Delta," however, we can elicit more information but astray from the original topic or original texts to encourage free explorations. They should still appear at the same frequency as before.

*tree view*: Users may only care about the full structure when they want to find something, so we allow the users to zoom out to enter the tree view, which displays all node titles on a tree-like structure. We need to separate branches from expansions, the former being successive queries and the latter being clarifications at the same level. However, we do expect that expansions can themselves have same or more levels than branches. Therefore, although both are nodes, we place expansions to the left and to the right of the expansions according to their position on the board, and we make expansions smaller and differently colored (need review). Note that only the direct expansions themselves display in such way. We will also show the main thread and the main card clearly.

*data structure*: The current form of interaction requires DEX to use a "pseudo-canvas," which does not need every card to have an absolute position on the same plane. Instead, we know that our main card may be on a certain layer, and the layers below are dimmed level by level. We show all the layers' parts that are in the vertical flow, and thing outside like their expansions (not including the main card one) and disabled branches can be dimmed. The children whose further expansions and branches are not displayed should have special appearance. Additionally, we can also manually control-left-click on them to toggle open their content without moving them over to the vertical flow, and their children are not shown.

## Cards

*length expectations and budgets*: We still don't want to have long responses for small questions. Instead of mandating an exact word count, we should prepare three prompt presets (other than the default empty one) that inform the expected length to the model, and in number of sentences plus some adjective like "concise" or "detailed". Cards that are expected to shorter should also be less wide (try to make their ratio the same as main thread cards).

*full vs title*: We cannot always display full texts for all cards since it is visually noisy, and we want to have titles for a card (usually in 10 words). The previous summaries that are generated with the marks are discarded. We will show the titles instead of the original prompts on the card title bar as well. To avoid visual noise and foster focus, we will display the title only for cards not in the main thread. Also shrink their size to just a little bar containing the title, so it is more visually balanced and appealing.

*adding new cards*: Adding new cards should be easy and should never need the mouse to set a location. Expansions have layout configuration: their length budget, whether they are to the left or right, and their width. The expansion prompt should be written on place instead of a pop-up field. They are automatically switched on as main card and continue.

*width vs height*: The width are not automatic and only manually set. The width is inherited to branches by default. The largest width is similar to what AI chats and document viewers have and is the initial one, and is designed to be the one that is most frequently the main thread. There are also three other presets that are usually for expansions with different expected detail of exploration. All of them share the same length budget presets but their default length budget chosen when adding new cards is correlated to their width. The width can still be changed after the card is made. The height is only automatically adjusted and should be continuously adjusted as the response stream goes to fit the length. When width are adjusted, the height are also adjusted so that the card size always fit the content.

*visual card*: Visual cards are always treated as expansions but they can be displayed in full and closer to the main card instead of in titles. Visual cards can have custom width mandated by their parent card. It is recommended for an expansion prompt asking for visuals to turn itself into a visual card completely so we can see it directly.

## Navigation & Minimalism

This is a theoretical introduction to the minimalist philosophy of both DEX itself and my vision of future software.

*modes*: We want it to be looking near stateless (but can have states). The reading mode we just implemented need to be discarded unfortunately. Entering tree view is a zooming out animation that doesn't look like a mode change.

*focus*: We want the user to focus. We want to hide the elements that are currently irrelevant to the user. If main card is on an expansion thread, the thread behind can be fainted like gray, and their children as well (except current one that is focused on), to avoid mixing up with the main card's layer. Their children, including branches and expansions, are dimmed and non-interactive, which means they will be layers lower than the normal expansions and will not collide with them. Users should not pay attention to them normally, but will neither be surprised of their complete disappearance when going one layer deeper.

*keyboard*: We want the user to navigate easily through keyboard, on the basis that we want to remove interaction at all except adding new cards, marking and scrolling. That's why we removed the exact positions of cards, removed arbitrary sizes and replace with presets. The main card is always centered by default. We shouldn't be able to move left or right (at least in current stage) or zoom in or out, unless we are in tree view mode. We want to add at least one keyboard way of doing every operation.

*mouse*: Actions need to be keyboard-accessible if possible, but they should first be mouse-accessible. Since mouse can move arbitrarily like keyboard, we must prepare reactions and animations for mouse movements as well, like dragging the expansion card from the left side to the right side, and it should actually look like being dragged instead of jumping instantly.

*new cards*: We know that new cards should display which side they belong (for expansions), their width, and their budget length while also offering ways to change them. Considering that we want to reduce the friction for the user to ask questions, we may as well consider display the states in minimal representation. For example, we can disallow them from choosing left or right when writing new expansions. We can also merge width and length preset into one decision, so users only need to decide the length preset among the four, and the width will automatically match. After the generation, it is up to user's choice to drag them between left and right or to change the width without regenerating the answer.

## References

- [The Humane Interface](https://en.wikipedia.org/wiki/The_Humane_Interface) — Jef Raskin, 2000 (book)
- [Magic Ink: Information Software and the Graphical Interface](https://worrydream.com/MagicInk/) — Bret Victor, 2006
- [Spatial Hypertext: An Alternative to Navigational and Semantic Links](https://people.engr.tamu.edu/shipman/spatialhypertext.html) — Frank Shipman & Catherine Marshall, 1999
