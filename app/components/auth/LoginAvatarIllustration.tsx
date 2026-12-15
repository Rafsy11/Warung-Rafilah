import React, { useId } from 'react';

const ILLUSTRATION_VIEWBOX = '36 60 952 840';
const DOODLE_STROKE_WIDTH = 2.6;

const PATH_CHARACTER_SILHOUETTE = "M436.1 409.6C435.7 414.9 434.2 422.5 437.1 427.4C440.1 432.6 455.6 439.1 461.3 441.5C478.8 449 499.9 455.7 514.3 468.6C536.7 488.8 546.9 531.3 556.7 559.5C559.2 566.8 574.8 606.6 572.5 611.1C571.1 613.9 565.2 616.9 562.7 618.8C564.6 630.5 568.5 642.4 572.7 653.5C588.2 654.8 648 639.8 663.1 632.7C676.2 626.5 698.5 610.2 712 608.9C727.8 607.3 755.1 615.5 769.9 621.2C774 622.8 784.5 623.9 785.7 628.9C786.9 633.8 780.1 635.3 776.8 635.6C764.7 636.7 753.6 629.6 741.4 630.4C741.8 631.9 741.3 633.6 741.9 635.1C743.1 638.3 746.4 640.4 746.9 644.1C747.5 647.6 744.8 650.4 745 653.8C745.4 658 750.2 661.2 747 665.5C743.1 670.7 725.5 670.2 719.5 670.4C709.9 670.8 701.5 676.4 691.9 677.4C684.2 678.1 676.2 675.1 668.7 676.9C657.8 679.5 646.6 688.9 636.9 694.5C618.3 705.4 599.3 716.1 579.3 724.4C567.8 729.1 554.4 735.2 541.7 731.7C532.3 729.1 526.9 720.4 519.7 714.8C519.2 716.2 517.8 717.4 517.5 718.9C516.6 723 518.2 727.7 518.4 731.8C519.6 750.7 521.5 769.8 521.5 788.7C521.5 793.4 523 811.3 519.7 813.8C516.9 815.8 474.7 814.5 467.9 814.5C419.4 814.5 370.8 814.5 322.3 814.5C308.4 814.5 294.5 814.4 280.7 814.5C276.8 814.5 268.7 816.4 266.1 812.5C262.4 807.1 267.7 771.6 268.7 763.6C270.3 750.8 271.1 737.7 273.1 725C273.8 720.8 276.1 716.9 276.4 712.7C276.9 706.4 273.6 649.4 272.1 645.4C271.5 644 269.9 643.1 269.2 641.7C265.3 643.2 258.5 644 255.6 646.8C252.2 650 250.6 656.5 248.2 660.5C233.3 686 204.4 740.1 168.6 708.9C147.4 690.3 143.8 655.8 141.2 629.6C138.6 603.9 135.5 578.1 133.6 552.3C132.8 540.8 133.1 521.7 129.8 511.1C127.7 504.5 116.4 491.7 112.3 482.4C104.6 464.8 98.6 447 90 429.8C87.6 425.1 81.5 415.6 84.4 410.2C90.6 398.7 100 422.2 102.7 424.8C103.8 425.9 105.5 426.2 106.8 427.1C106.9 425.6 108 424.2 107.9 422.7C107.5 413.5 90.8 388.5 97.1 380.8C106 369.7 111.1 393.8 113.9 396.9C115 398 116.8 398.1 118 399.1C118.1 397.5 119 396.1 118.9 394.5C118.7 388.7 105.4 362 119.1 362.7C130 363.3 132.4 396.7 138.3 403.8C139.3 405 141.1 405 142.2 406C142.6 403.2 143.5 401.7 143.3 398.7C142.8 393.2 133.2 362 145.9 364.7C153.2 366.2 154 379.3 155.3 385C159.8 403.9 161.6 425.2 171.1 442.2C172.4 441.2 174.3 441.3 175.4 440.2C180.6 434.9 182.7 406.2 197.1 411.6C199.8 412.6 200.4 414.9 200.4 417.5C200.5 423.2 196.8 429.6 195.3 435.1C193.8 440.9 192.9 447 192.1 453C190.8 462.7 189.8 471.5 186 480.7C183.9 486.1 179.7 491.5 178.6 497.2C177.5 503.3 188.7 552.3 191.9 557.9C192.7 559.3 194.3 560.1 195.2 561.3C202.5 553.9 205.9 544.4 210.7 535.1C223.8 509.7 235.7 479.8 259.7 462.7C276.1 451 309.5 441.6 329.2 433.9C335.3 431.5 351.8 422.6 353.6 416.5C355.7 409.6 355.5 400.3 355.5 393.2C355.6 387.4 356.5 380.6 355.4 375C354.3 369.6 350.2 366.3 347.3 361.9C341.1 352.3 332.5 341.9 327.8 331.4C323.4 321.6 326.6 315.4 325.1 306.1C324.3 301.8 321.9 297.9 320.8 293.8C316.6 278.2 313.9 261.1 318.2 245.2C322.9 227.7 335.9 227.7 344 217.4C352.8 206.1 354.5 196.2 369.8 189.2C387.8 181 412.5 181.7 430.8 188.4C440.4 191.9 449.8 197.5 459.9 199.2C465.6 200.2 472.3 201.2 478 200.1C489.1 198.1 492.3 194.3 498.3 207.5C502.6 216.8 504.3 230.8 499.9 240.3C497.7 245 493.3 248.6 492.6 254C491.8 260.8 495.3 267.1 493.9 274.4C492.6 281.5 490.3 290.1 487.4 296.7C486 299.9 483.8 302.7 482.9 306.1C480.9 314 481.9 323.7 481.4 331.9C479.9 356.1 472.8 386.6 452.2 401.8C447.4 405.3 441.5 407.1 436.1 409.6Z";
const PATH_HEAD_NECK = "M439.8 411.6C439.2 417.6 438 424.5 440.7 430.5C446 442 457.6 437.7 454.2 454.9C450.6 473.2 433 476.3 417 476.5C390.1 476.9 361.7 475.4 341.2 455.1C337.3 451.2 336.4 448.4 336.4 442.9C336.1 429.3 346.1 431.2 349.7 420.4C352.7 411.7 352.5 399.1 352.5 390C352.6 379.5 354.8 366.7 347.7 357.7C344.7 353.9 339.6 354.1 336.1 351C326.3 342.4 319.4 326.1 321.6 313.1C322 310.4 323.5 308.1 324 305.5C325.1 300.5 320.4 287.1 323.8 285C326.4 283.3 341.5 284.1 345.8 283.5C349.2 270.5 358.4 265.1 360.3 253.9C361.3 247.8 357.6 237.1 363.2 232.8C368.5 228.6 379 230.5 385.3 230.5C396.1 230.5 408.2 229 418.8 231.3C429.8 233.7 439.6 239.8 450.5 242.5C456.8 244.1 489.6 242 491.6 244.8C493.4 247.3 490.5 252.4 490.4 255.2C490.2 259.9 492.5 264.1 492.4 268.8C492.3 277 487.9 285.1 486.7 293.2C480.4 334.8 491.1 394.2 439.8 411.6Z";
const PATH_CHIN_SHADOW = "M378.9 389.7C379.8 388.7 381.5 390 382.7 390.6C388.5 393.6 393.5 398.2 399.6 401C408.4 405.1 419.2 408.2 429.1 408.3C432.6 408.4 439.2 405.7 441.8 409.1C443.9 411.8 443.3 422.5 442.6 425.8C440.8 435.2 435.1 426.6 430.3 425.2C426.7 424.2 422.8 424.4 419.2 423.5C407.6 420.5 396.7 413.8 388.7 405C386.9 403 376.9 392 378.9 389.7Z";
const PATH_HAIR_MAIN = "M483.6 308C481.5 292.1 483.2 273.9 475.7 259.7C463.8 262 451.6 262.5 439.7 259.6C417.3 254 399.2 238.5 376.3 250.5C376.6 260.7 377.7 271.4 371.7 280.3C369 284.1 365.1 287 363.4 291.5C360.4 299.4 365.1 308.8 362.3 316.5C361.7 318.1 360 318.9 359.2 320.4C357.8 319.4 355.7 319.4 354.6 318.2C352.1 315.6 351.8 311.1 349.9 308.1C340.3 292.6 330.4 303.7 321.9 311.9C312.7 290.3 305.9 251.9 319 230.7C324.7 221.5 334.5 220.5 340.1 213.3C343.5 209 344.7 203.1 348.2 198.6C362.7 179.9 387.9 178.4 409.6 179.5C432 180.6 450.4 194.2 468.6 195.8C477.5 196.5 487 187.5 495.4 193C507.6 201.1 508.8 230.7 504.5 243C502.6 248.3 498.4 252.5 497.5 258C496.5 264.4 497.9 271.3 497.5 277.7C497.1 285 494.7 292.4 492 299.2C491.1 301.5 490.2 305.1 488.3 306.7C487 307.7 485 307.2 483.6 308Z";
const PATH_HAIR_NAPE = "M336.1 346C339 346.8 350.2 348.5 351 349.1C355.6 352.2 357.1 368 355.3 373C354.8 374.4 353 375.1 352.3 376.5C343 368.7 337.1 358.1 336.1 346Z";
const PATH_WAVE_ARM = "M134.2 373.3C135 371 136.2 365.6 137.7 363.7C143 356.7 152.8 363 155.1 368.9C162.6 388.7 161.1 411.9 171.5 430.3C172.7 429.2 174.6 429.1 175.7 427.9C181.8 420.7 179.2 409.8 192.9 407.7C195.4 407.3 198.8 407.3 201 408.9C207.7 413.9 196.6 445.8 195.3 454.3C194 463.8 193.3 472.6 189.9 481.6C187.7 487.3 182.9 493.3 181.9 499.3C181.1 504.4 192.5 550.5 195.1 556.3C195.8 557.9 197.3 558.9 198.1 560.4C201.8 556.9 202 556.9 205 552.4C205.9 551.1 206.6 549 208.2 548.9C211.1 548.7 211.2 558.7 211.7 560.6C213.4 567.6 218.2 587.4 222.9 592C225.5 594.5 229.5 595.3 232.7 597C241.2 601.5 272.1 620.5 273.6 629.2C275 637 269.9 636.5 265.1 640.3C261.6 643.1 259.4 647.9 257.3 651.8C242.4 680.3 219.8 729.7 180.1 719.8C158.1 714.3 147.8 687.1 143.3 667.4C135.3 631.6 133.7 593.4 130.8 556.8C129.7 543.5 130.4 528.2 127.1 515.2C124.9 506.7 115.2 497.8 111.1 489.2C102.9 472.5 98.1 454.4 89.6 437.7C86.3 431.3 74.1 409.9 84 405C86.6 403.7 91.9 403.8 94.8 403.5C93.8 384.8 83.9 376.6 108.5 374.8C109.6 367.3 109.4 358.9 119.3 359.3C122.2 359.4 124.6 360.1 126.7 362.3C128.2 363.9 131.8 370.3 134.2 373.3Z";
const PATH_TAP_ARM = "M576.6 650.3C596.3 648.3 640 638.5 657.9 630.7C674.1 623.6 693.3 607.6 710.7 605.7C728.2 603.8 756.6 612 773.1 618.3C778.4 620.3 787.5 620.9 789.4 627.2C795.1 645.8 762.6 636.1 755.7 635.7C754 635.6 752.2 636.3 750.4 636.3C750.4 642.5 753.1 665.2 749.6 668.9C744.9 673.8 729 673.2 722.6 673.4C713.2 673.8 705.1 679.2 695.7 680.3C687.6 681.2 678.4 678.2 670.7 680.1C661.6 682.4 651.9 690.4 643.9 695.2C618.7 710.3 571 740.2 541.3 735.3C528.6 733.2 529.1 725.8 521.2 721.2C519.8 720.4 517.9 720.9 516.4 720.3C516.1 723.7 517.6 740.1 514.2 739.9C508.5 739.5 501.2 721.5 500.7 716.6C498.1 693.6 498.5 669.9 498.5 646.8C498.5 640 496 627.8 501.1 622.5C503.6 620 539.8 604.3 544.4 603.2C547.2 602.5 549.8 602.5 552.7 602.4C556.9 602.4 565.8 600.6 568.8 604.4C572.4 608.7 565.6 614.3 565.8 619.1C566.1 626.2 573.2 643.9 576.6 650.3Z";
const PATH_CURLED_FINGER_SHADOW = "M731.6 629.8C741.3 629.6 753.6 647.6 743.2 653.3C739.4 655.4 731.3 652.5 726.9 652.5C722.1 652.5 714.3 654.3 710.3 650.8C703.1 644.3 714.6 634 720.4 631.7C723.7 630.4 728.1 629.9 731.6 629.8Z";
const PATH_SHIRT_FULL = "M351.2 416.6C351.5 418.1 352.7 419.4 352.8 421C353.2 427 349.7 431.4 353.5 437C367 457.1 419.4 473 435.6 449.5C440.6 442.3 437.1 433.5 437.2 425.4C449.1 426.4 458.6 434.3 469.7 439.1C486.5 446.3 505.4 452.4 519.2 464.7C541.7 484.8 551.7 527.2 560.9 555.3C565 567.5 581.5 603 577.2 614.2C572 627.6 561.7 617.8 558.7 618C553.9 618.4 518.8 636.4 513.7 639.9C513.3 656.8 514.8 673.3 515.5 690.1C515.8 696.5 514.9 703.6 516.4 709.8C517.4 714.2 521.6 715 522.6 719.3C524.3 726.9 523.1 736.6 523.7 744.6C525.4 768.5 530.2 795.8 524.9 819.2C469.9 821.1 414.6 819.5 359.6 819.5C330.8 819.5 289.1 822.6 262 818.3C261.4 808.3 259.8 797.7 260.6 787.7C262.3 765.7 265.8 743.2 268.5 721.3C269 717.5 270.8 714.4 271.5 710.8C272.8 704.6 271.1 697.7 270.7 691.5C270.2 685 270 653.6 266.4 650.6C264.4 649 258.8 647.9 256.3 647.1C257.4 645.5 260.5 644.5 259.7 642C258.6 638.5 243.5 629.6 239.9 627C231.5 621.1 213.4 612.2 207.2 605.5C202.8 600.8 197.5 580.8 196.3 574C195.6 570.5 197.2 566.8 196.4 563.5C195.9 561.2 193.3 560.5 193.3 557.9C193.2 552.6 209.8 524.3 213.2 517.9C222.9 500.1 230.7 480.2 245.8 466C264.5 448.5 292.9 441.9 316.3 432.8C328.5 428.1 338.7 419 351.2 416.6Z";
const PATH_APRON = "M352.2 417.9C349.5 457.8 350.2 500.3 359 539.5C369.3 540.9 379 539.6 389.4 539.5C416.4 539.2 443.5 539.9 470.4 538C471 514.2 458.7 482.6 449.3 460.5C444.4 448.9 438.4 439.5 436.8 426.9C447.9 427.4 449.4 429.8 458 436.9C457.2 438.6 455.3 440.1 455.4 442.2C455.5 448.2 464.6 461.2 467.4 467.1C478.6 490.6 486.6 516 492.9 541.2C500.1 570 504.3 599.7 508.8 629C510.2 638.2 512.5 647.4 513.4 656.5C515 673.2 513.7 690.2 515.5 706.8C516.2 712.3 519.9 715.9 521 721.3C522.7 730.2 522 740.2 522.5 749.2C523.8 772 527.8 795.9 523 818.2C482 819.6 440.7 818.5 399.7 818.5C354.9 818.5 310 819.5 265.3 818.3C260.5 799.3 265.5 728.6 274.1 711.9C276.2 712.6 276.8 714.9 279.5 713.8C290.3 709.5 312.1 663.8 316.5 652C328.3 619.6 334.8 582.4 335.5 547.9C336 528.3 333.5 508.9 333.5 489.3C333.5 477.2 333 465 333.5 452.9C333.7 447.6 335.9 441.5 335.4 436.2C335 432.7 333.3 432.7 331.8 430C338.2 422.9 342.8 419.5 352.2 417.9Z";
const PATH_SLEEVE_FOLD_LEFT = "M295.4 579C299.5 601.9 286.9 683.2 278.7 706.3C276.2 696.3 270.7 638.4 272.4 629.6C274.2 620.7 290.4 588.5 295.4 579Z";
const PATH_SLEEVE_FOLD_RIGHT = "M514 549C521.8 567 522.6 588.7 526.7 608C527.8 613.3 533.3 624.5 530.5 629.5C528.2 633.7 519.9 635.2 515.8 636.8C511 620.6 513.9 602.1 514.5 585.3C515 573.1 513.2 561.2 514 549Z";
const PATH_TABLET_DEPTH = "M753.9 580.1Q759.0 566.0 774.0 566.0L903.0 566.0Q918.0 566.0 912.9 580.1L857.1 734.9Q852.0 749.0 837.0 749.0L708.0 749.0Q693.0 749.0 698.1 734.9Z";
const PATH_TABLET_BEZEL = "M742.9 576.1Q748.0 562.0 763.0 562.0L893.0 562.0Q908.0 562.0 902.9 576.1L847.1 728.9Q842.0 743.0 827.0 743.0L697.0 743.0Q682.0 743.0 687.1 728.9Z";
const PATH_TABLET_SCREEN = "M755.1 582.4Q758.0 575.0 766.0 575.0L885.0 575.0Q893.0 575.0 890.1 582.4L835.9 720.6Q833.0 728.0 825.0 728.0L706.0 728.0Q698.0 728.0 700.9 720.6Z";

export interface LoginAvatarIllustrationProps {
  className?: string;
}

/**
 * Single-source resolution-independent editorial vector illustration for the Fahinex POS /login panel.
 * Wraps all organic character layers inside one unified outer silhouette `<clipPath>` (equivalent to
 * a Figma Mask Group) with deep internal layer overlap so joints stay 0.00px seamless with zero white
 * bleed-out across Light, Dark, and Forced Colors modes via CSS custom properties on `.login-avatar-pane`.
 *
 * @param props - Optional className applied to the root decorative `<svg>` element.
 * @returns Decorative theme-adaptive inline SVG element with zero layout shift across theme toggles.
 * @example
 * ```tsx
 * <aside aria-hidden="true" className="login-avatar-pane select-none">
 *   <LoginAvatarIllustration className="login-avatar-svg" />
 * </aside>
 * ```
 */
export default function LoginAvatarIllustration({ className }: LoginAvatarIllustrationProps) {
  const uid = useId();
  const characterClipId = `${uid}-character-clip`;
  const headClipId = `${uid}-head-clip`;
  const tapArmClipId = `${uid}-tap-clip`;

  return (
    <svg
      viewBox={ILLUSTRATION_VIEWBOX}
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="geometricPrecision"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      role="presentation"
    >
      <defs>
        <clipPath id={characterClipId}>
          <path d={PATH_CHARACTER_SILHOUETTE} />
        </clipPath>
        <clipPath id={headClipId}>
          <path d={PATH_HEAD_NECK} />
        </clipPath>
        <clipPath id={tapArmClipId}>
          <path d={PATH_TAP_ARM} />
        </clipPath>
      </defs>

      {/* 1. Ambient POS Vector Doodles (Pure Mathematical Primitives) */}
      <g
        id="login-art-doodles"
        fill="none"
        stroke="var(--login-art-line)"
        strokeWidth={DOODLE_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Shopping Bag */}
        <g transform="translate(124, 224)">
          <path d="M12 24 L62 24 L68 84 Q68.5 90 62 90 L12 90 Q5.5 90 6 84 Z" />
          <path d="M23 24 V17 A14 14 0 0 1 51 17 V24" />
          <line x1="57" y1="24" x2="62" y2="90" opacity="0.55" />
          <circle cx="23" cy="34" r="2.3" fill="var(--login-art-line)" stroke="none" />
          <circle cx="51" cy="34" r="2.3" fill="var(--login-art-line)" stroke="none" />
        </g>

        {/* Receipt */}
        <g transform="translate(222, 108)">
          <path d="M8 8 L16 14 L24 8 L32 14 L40 8 L48 14 L56 8 L64 14 V82 L56 76 L48 82 L40 76 L32 82 L24 76 L16 82 L8 76 Z" />
          <line x1="20" y1="30" x2="40" y2="30" />
          <line x1="48" y1="30" x2="53" y2="30" />
          <line x1="20" y1="43" x2="42" y2="43" />
          <line x1="48" y1="43" x2="53" y2="43" />
          <line x1="20" y1="56" x2="36" y2="56" />
          <line x1="46" y1="56" x2="53" y2="56" />
        </g>

        {/* QR Code */}
        <g transform="translate(556, 114)">
          <path d="M0 16 V0 H16" />
          <path d="M72 0 H88 V16" />
          <path d="M88 72 V88 H72" />
          <path d="M16 88 H0 V72" />
          <rect x="13" y="13" width="24" height="24" rx="3" />
          <rect x="20" y="20" width="10" height="10" rx="1.5" fill="var(--login-art-line)" stroke="none" />
          <rect x="51" y="13" width="24" height="24" rx="3" />
          <rect x="58" y="20" width="10" height="10" rx="1.5" fill="var(--login-art-line)" stroke="none" />
          <rect x="13" y="51" width="24" height="24" rx="3" />
          <rect x="20" y="58" width="10" height="10" rx="1.5" fill="var(--login-art-line)" stroke="none" />
          <g fill="var(--login-art-line)" stroke="none">
            <rect x="49" y="49" width="7" height="7" rx="1.2" />
            <rect x="61" y="49" width="7" height="7" rx="1.2" />
            <rect x="70" y="59" width="7" height="7" rx="1.2" />
            <rect x="49" y="61" width="7" height="14" rx="1.2" />
            <rect x="61" y="68" width="16" height="7" rx="1.2" />
            <rect x="60" y="59" width="6" height="6" rx="1.2" />
          </g>
        </g>

        {/* Price Tag + Barcode */}
        <g transform="translate(724, 152)">
          <path d="M4 18 C14 3 34 8 44 26 C47 32 47 39 45.8 45.8" />
          <g transform="translate(46, 20) rotate(36)">
            <path d="M0 16 L16 0 H68 A6 6 0 0 1 74 6 V36 A6 6 0 0 1 68 42 H16 L0 26 Z" />
            <circle cx="15" cy="21" r="4.2" />
            <line x1="29" y1="11" x2="29" y2="31" strokeWidth={2.4} />
            <line x1="36" y1="11" x2="36" y2="31" strokeWidth={3.2} />
            <line x1="44" y1="11" x2="44" y2="31" strokeWidth={2.2} />
            <line x1="51" y1="11" x2="51" y2="31" strokeWidth={3.0} />
            <line x1="59" y1="11" x2="59" y2="31" strokeWidth={2.4} />
          </g>
        </g>

        {/* Coffee Cup */}
        <g transform="translate(772, 276)">
          <path d="M12 12 L16 4 H50 L54 12" />
          <rect x="7" y="12" width="52" height="9" rx="3.5" />
          <path d="M12 21 L18 82 A4 4 0 0 0 22 86 H44 A4 4 0 0 0 48 82 L54 21" />
          <line x1="14.5" y1="40" x2="51.5" y2="40" />
          <line x1="16.5" y1="64" x2="49.5" y2="64" />
        </g>

        {/* 2 Crisp 4-Point Sparkles */}
        <path
          d="M262 264 Q262 276 274 276 Q262 276 262 288 Q262 276 250 276 Q262 276 262 264 Z"
          strokeWidth={2.3}
        />
        <path
          d="M684 282 Q684 293 695 293 Q684 293 684 304 Q684 293 673 293 Q684 293 684 282 Z"
          strokeWidth={2.3}
        />

        {/* Subtle Geometric Accents */}
        <circle cx="152" cy="152" r="7.5" strokeWidth={2.4} />
        <circle cx="696" cy="116" r="5.5" strokeWidth={2.4} />
        <circle cx="888" cy="264" r="5" strokeWidth={2.4} />
        <circle cx="486" cy="122" r="4" fill="var(--login-art-line)" stroke="none" />
        <circle cx="606" cy="348" r="4.2" fill="var(--login-art-line)" stroke="none" />
        <circle cx="102" cy="708" r="4.5" fill="var(--login-art-line)" stroke="none" opacity="0.65" />
      </g>

      {/* 2. Countertop POS Tablet & Stand (Behind Tapping Hand) */}
      <g id="login-art-counter-pos">
        <path
          d="M792 732 L855 648 L898 784 Q902 797 894 803 Q888 806 878 806 H720 Q712 806 712 800 Q712 794 720 794 H798 L786 742 Z"
          fill="var(--login-art-bezel-shade)"
        />
        <path
          d="M786 742 L855 648 L874 748 H786 Z"
          fill="var(--login-art-screen)"
          opacity="0.45"
        />
        <path d={PATH_TABLET_DEPTH} fill="var(--login-art-bezel-shade)" />
        <path d={PATH_TABLET_BEZEL} fill="var(--login-art-bezel)" />
        <path d={PATH_TABLET_SCREEN} fill="var(--login-art-screen)" />

        <g opacity="0.92">
          <path d="M768 589 H876 L872 599 H764 Z" fill="var(--login-art-ui-bar)" />
          <path d="M816 610 H864 L852 642 H804 Z" fill="var(--login-art-ui-tile)" />
          <path d="M798 652 H846 L834 684 H786 Z" fill="var(--login-art-ui-tile)" />
          <path d="M726 697 H822 L816 713 H720 Z" fill="var(--login-art-shirt)" opacity="0.88" />
          <circle cx="786" cy="629" r="18" fill="var(--login-art-shirt)" opacity="0.22" />
          <circle
            cx="786"
            cy="629"
            r="10"
            fill="none"
            stroke="var(--login-art-shirt)"
            strokeWidth={2.2}
            opacity="0.72"
          />
        </g>
      </g>

      {/* 3. Cashier Character Organic Vector Layers (Unified Silhouette Mask — 0px Gaps, 0px Bleed) */}
      <g id="login-art-character" clipPath={`url(#${characterClipId})`}>
        {/* Waving Left Arm & 5-Fingered Hand */}
        <g>
          <path d={PATH_WAVE_ARM} fill="var(--login-art-skin)" />
          <path
            d="M150 478 Q151 462 162 452"
            fill="none"
            stroke="var(--login-art-skin-shadow)"
            strokeWidth={2.6}
            strokeLinecap="round"
          />
          <path
            d="M210 606 Q216 626 218 646"
            fill="none"
            stroke="var(--login-art-skin-shadow)"
            strokeWidth={2.6}
            strokeLinecap="round"
          />
        </g>

        {/* Tapping Right Arm & Hand (In Front of POS Tablet) */}
        <g>
          <path d={PATH_TAP_ARM} fill="var(--login-art-skin)" />
          <path
            d={PATH_CURLED_FINGER_SHADOW}
            fill="var(--login-art-skin-shadow)"
            clipPath={`url(#${tapArmClipId})`}
          />
        </g>

        {/* Head, Ear, Neck & Clipped Chin Cel-Shadow */}
        <g>
          <path d={PATH_HEAD_NECK} fill="var(--login-art-skin)" />
          <path
            d={PATH_CHIN_SHADOW}
            fill="var(--login-art-skin-shadow)"
            clipPath={`url(#${headClipId})`}
          />
        </g>

        {/* Swept Hair Silhouette (Dominates Outer Clip Boundary) */}
        <g fill="var(--login-art-hair)">
          <path d={PATH_HAIR_MAIN} />
          <path d={PATH_HAIR_NAPE} />
        </g>

        {/* Core Teal Shirt Full Backplate (Dominates Outer Clip Boundary) */}
        <path d={PATH_SHIRT_FULL} fill="var(--login-art-shirt)" />

        {/* Deep Teal Merchant Apron & Sleeve Fold Shadows */}
        <g fill="var(--login-art-apron)">
          <path d={PATH_SLEEVE_FOLD_LEFT} />
          <path d={PATH_SLEEVE_FOLD_RIGHT} />
          <path d={PATH_APRON} />
        </g>
      </g>

      {/* 4. Minimalist POS Counter Bar */}
      <g id="login-art-counter">
        <rect x="74" y="806" width="876" height="32" rx="4" fill="var(--login-art-counter)" />
        <line
          x1="78"
          y1="808"
          x2="946"
          y2="808"
          stroke="var(--login-art-counter-highlight)"
          strokeWidth={2.2}
          strokeLinecap="round"
        />
      </g>

      {/* 5. Floating Transaction Success Badge (Right Side Above Tablet) */}
      <g id="login-art-success-badge">
        <rect
          x="632"
          y="410"
          width="260"
          height="80"
          rx="40"
          fill="none"
          stroke="var(--login-art-line)"
          strokeWidth={2}
          opacity="0.45"
        />
        <rect
          x="640"
          y="418"
          width="244"
          height="64"
          rx="32"
          fill="var(--login-art-badge-bg)"
          stroke="var(--login-art-badge-ring)"
          strokeWidth={2.2}
        />
        <circle cx="674" cy="450" r="20" fill="var(--login-art-shirt)" />
        <path
          d="M665 450.5 L671.5 457 L684 443.5"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={3.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect
          x="710"
          y="438"
          width="136"
          height="9"
          rx="4.5"
          fill="var(--login-art-badge-bar-primary)"
        />
        <rect
          x="710"
          y="454"
          width="88"
          height="7"
          rx="3.5"
          fill="var(--login-art-badge-bar-muted)"
        />
      </g>
    </svg>
  );
}
