# Critique on Sensecape

*Written 2026-12-07*

I read about Sensecape, a promising application focused on making learning non-linear, published as a paper. When I learned about it as an outsider, I can make better and clearer observations of it, which can help me improve my DEX as well.

We first observe its demo visually. I felt that its features were slightly different than mine, for which I would still need to learn to use. From that, I also realized that many people are used to talking with a chatbot linearly, and Sensecape broke that convention. So what I would do is to **encourage in DEX that most interactions can be done linearly, like vertically in the canvas** (even though it has 2D capability), and no mouse scrolling around is needed. Their analysis and citations proved that many people are unsatisfied with linear workflow, but there's no proof that theirs is more preferred.

Another important point is that their product doesn't control the length of outputs. We can see from the demo video that their canvas frame is shaking as the LLM generates output, and then the canvas is packed with words. This looks more intimidating than having GPT listing more than 10 items for which we need to explore non-linearly. Early ChatGPT models had this problem, but now it's less severe. I just removed the previous strict length limit too to make AI speak more naturally, but I am just going to make up for that in some other ways.

For someone like me, I would prefer to have a hint of what to pay attention to. In this case, **we can develop a reading mode that should be entered easily, or always**. In this state, we track the card the user is reading. On a stream of cards representing the current thread, the expansion cards not in the way will be dimmed, transitioned to default size or a even smaller fixed size, and they will show their pre-generated summary in their card (as described later).

As for their hierarchy and subtopic feature, this is not really important. I don't think people need to dive into another topic, and if they do, I believe having them all inside one canvas is more straightforward than using a complex data structure. For example, **we put the different but related subconversations far away in a canvas, and I use a better way to display all of them concisely**, so people can still use the same spatial sense throughout.

When Sensecape is zoomed out, it shows different levels of pre-generated summary for each card. That looks expensive. My DEX has a similar feature as well (it's automatically carried out by AI). My DEX shows the original prompts, which can have arbitrary length. **We should pre-generate a summary as well, 40-80 words**, likely in the same pass as the guidance marks, if possible, which is very much enough. We should also smooth how a card is slowly transitioned into summary as I zoom out. Now it is very raw and rigid.

Now back to the paper itself. So it opens the article by arguing that an investigation involves information exploration and sensemaking. This is largely true. However, we should not assume the user is going to spend time arranging the cards just to make sense. Likely they will be laid out randomly as-is, or even automatic. What makes more sense is to give users an optional way of laying out their thoughts. **In the future, probably, I will give a convenient way of leaving comments, i.e. personal understanding and other things after each card.** Then the comments will be hidden with a visual indicator outside, and they will have replies secretly in the background, and users can come back at any time to read the feedback. This is also super beneficial for the personalization, and this is also good for their writing skills, as my life philosophy stressed.

In the end, the report found that less than half of the people agreed with Sensecape, and the most popular rejecting reason is that Sensecape was difficult to learn. That's why **I should make DEX as simplistic and minimal as possible, in the same way I always imagined future software products to be (I will describe this feeling in detail in future essays)**. This critique's suggestion on DEX can be acted upon instantly, and further refinements will be described in [Convenient Interaction of Canvas](convenient-interaction-of-canvas.md) as I construct the culminating answer to the core of DEX interactions.

## References

- [Sensecape: Enabling Multilevel Exploration and Sensemaking with Large Language Models](https://arxiv.org/abs/2305.11483) — Sangho Suh, Bryan Min, Srishti Palani, Haijun Xia, UIST 2023
- [Graphologue: Exploring Large Language Model Responses with Interactive Diagrams](https://arxiv.org/abs/2305.11473) — Peiling Jiang, Jude Rayan, Steven P. Dow, Haijun Xia, UIST 2023
