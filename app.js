

// Small helpers used by multiple pages (index, players, coaches)
(function(){
document.addEventListener('click', (e)=>{
if(e.target.matches('.hamburger')){
document.querySelector('.sidebar').classList.toggle('open');
}
});
})();