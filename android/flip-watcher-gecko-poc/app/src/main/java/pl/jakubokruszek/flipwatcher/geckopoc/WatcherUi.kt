package pl.jakubokruszek.flipwatcher.geckopoc

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** Shared presentation only. No preferences, collection state or browser access. */
object WatcherUi {
    val background=Color.rgb(13,16,19)
    val surface=Color.rgb(23,27,32)
    val raised=Color.rgb(32,38,45)
    val border=Color.rgb(49,56,65)
    val text=Color.rgb(245,243,237)
    val muted=Color.rgb(164,173,184)
    val gold=Color.rgb(213,180,94)
    val good=Color.rgb(85,193,153)
    val danger=Color.rgb(238,125,124)
    fun dp(context:Context,value:Int)=(value*context.resources.displayMetrics.density+.5f).toInt()
    fun panel(context:Context,raised:Boolean=false)=GradientDrawable().apply {
        setColor(if(raised)WatcherUi.raised else surface)
        cornerRadius=dp(context,20).toFloat();setStroke(dp(context,1),border)
    }
    fun button(view:Button,primary:Boolean=false,danger:Boolean=false){
        val context=view.context
        val accent=if(danger)WatcherUi.danger else gold
        fun background(pressed:Boolean)=GradientDrawable().apply {
            setColor(if(primary)if(pressed)Color.rgb(229,201,131)else accent else if(pressed)raised else surface)
            cornerRadius=dp(context,14).toFloat();setStroke(dp(context,1),if(primary||danger)accent else border)
        }
        view.apply {
            isAllCaps=false;setSingleLine(false);maxLines=Int.MAX_VALUE;textSize=15f;typeface=Typeface.create("sans-serif-medium",Typeface.NORMAL)
            minHeight=dp(context,48);minimumHeight=dp(context,48);minWidth=0
            setPadding(dp(context,16),dp(context,10),dp(context,16),dp(context,10))
            backgroundTintList=null
            this.background=StateListDrawable().apply{addState(intArrayOf(android.R.attr.state_selected),background(true).apply{setStroke(dp(context,1),gold)});addState(intArrayOf(android.R.attr.state_pressed),background(true));addState(intArrayOf(),background(false))}
            setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled),intArrayOf()),intArrayOf(WatcherUi.muted,if(primary)WatcherUi.background else if(danger)WatcherUi.danger else WatcherUi.text)))
            stateListAnimator=null
        }
    }
    fun label(context:Context,value:String,size:Float=16f,muted:Boolean=false,bold:Boolean=false)=TextView(context).apply {
        text=value;textSize=size;setTextColor(if(muted)WatcherUi.muted else WatcherUi.text)
        typeface=Typeface.create(if(bold)"sans-serif-medium"else"sans-serif",Typeface.NORMAL)
        isSaveEnabled=false;includeFontPadding=false
        setLineSpacing(dp(context,3).toFloat(),1f)
        setPadding(0,dp(context,5),0,dp(context,5))
    }
    fun space(context:Context,height:Int)=View(context).apply{layoutParams=LinearLayout.LayoutParams(1,dp(context,height))}
    fun column(context:Context,padding:Int=16,raised:Boolean=false)=LinearLayout(context).apply {
        orientation=LinearLayout.VERTICAL;isSaveEnabled=false;background=panel(context,raised)
        val inset=dp(context,padding);setPadding(inset,inset,inset,inset)
    }
    fun collapsible(parent:LinearLayout,title:String,identity:String,body:LinearLayout):LinearLayout {
        body.tag="$identity.content";body.visibility=View.GONE
        val toggle=Button(parent.context).apply{
            tag=identity;text="$title  +";button(this)
            layoutParams=LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(context,12)}
            setOnClickListener{val open=body.visibility!=View.VISIBLE;body.visibility=if(open)View.VISIBLE else View.GONE;text=if(open)"$title  −"else"$title  +";contentDescription=if(open)"$title, rozwinięte"else"$title, zwinięte"}
        }
        parent.addView(toggle);parent.addView(body);return body
    }
    fun decorate(view:View){
        when(view){
            is android.widget.CheckBox->{view.setTextColor(text);view.buttonTintList=ColorStateList.valueOf(gold)}
            is Button->button(view)
            is TextView->view.setTextColor(muted)
            is android.view.ViewGroup->for(i in 0 until view.childCount)decorate(view.getChildAt(i))
        }
    }
}
